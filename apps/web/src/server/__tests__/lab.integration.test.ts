import type { HopRequest, HopResponse } from "@workspace/lib/apply";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { alertEvents, conversationRuns, labTests, labUsage } from "@workspace/lib/db/schema-lab";
import type { ModelConfig } from "@workspace/lib/providers";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-long-enough");
vi.stubEnv("ONBOARDING_LLM_TARGET", "stub:stub");

const { createBrand, createCompetitor, createPrompt, createRun, deleteBrand, rebuildRollups } = await import(
	"@/test/integration/stats-fixtures"
);
const lab = await import("@workspace/lib/lab");

const NOW = new Date("2026-12-10T12:00:00Z");
const DAY = 86_400_000;
const STALE_AFTER_MS = 2 * 3_600_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const STUB: ModelConfig = { model: "claude", provider: "stub", webSearch: false } as ModelConfig;

let brandId: string;
let brandOrg: string;
let promptId: string;

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme", website: "https://acme.example" });
	[{ organizationId: brandOrg }] = await db
		.select({ organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId));
	promptId = await createPrompt(brandId, { value: "Quel logiciel de paie pour une PME à Abidjan ?" });
	await createCompetitor(brandId, "Rival", ["rival.example"]);
});

afterAll(async () => {
	vi.unstubAllEnvs();
	await deleteBrand(brandId);
});

describe("alert rules", () => {
	const posted: { url: string; body: string; headers: Record<string, string> }[] = [];
	let failNext = false;
	const send = async (url: URL, init: HopRequest): Promise<HopResponse> => {
		posted.push({ url: String(url), body: String(init.body), headers: init.headers });
		if (failNext) {
			failNext = false;
			return { status: 503, body: "down", headers: new Headers() };
		}
		return { status: 200, body: "ok", headers: new Headers() };
	};
	const deps = (at: Date, report?: Awaited<ReturnType<typeof lab.buildWatchReport>>) => ({
		now: () => at.getTime(),
		send,
		checkUrl: async () => undefined,
		appUrl: "https://app.mentazia.example",
		...(report ? { report: async () => report } : {}),
	});

	it("reads a real drop from the rollups and sends it once, signed", async () => {
		// Named in every answer three weeks ago, in none this week.
		for (let i = 0; i < 12; i++) {
			await createRun(brandId, promptId, { at: daysAgo(20 - (i % 5)), brandMentioned: true, competitors: [] });
		}
		for (let i = 0; i < 6; i++) {
			await createRun(brandId, promptId, { at: daysAgo(1 + (i % 3)), brandMentioned: false, competitors: ["Rival"] });
		}
		await rebuildRollups(brandId);
		const report = await lab.buildWatchReport(brandId, NOW);
		expect(report.brand).toMatchObject({ recentRate: 0, baselineRate: 1, recentRuns: 6, baselineRuns: 12 });
		expect(report.items.some((item) => item.kind === "competitor-ahead" && item.subject === "Rival")).toBe(true);

		const { id: channelId, secret } = await lab.addChannel(brandId, {
			kind: "webhook",
			label: "SI",
			target: "https://hooks.acme.example/in",
		});
		expect(secret).toMatch(/^[0-9a-f]{64}$/);
		await lab.saveRule(brandId, {
			kind: "visibility-drop",
			threshold: 20,
			channelIds: [channelId],
			minIntervalHours: 24,
			enabled: true,
		});

		const first = await lab.evaluateBrandAlerts(brandId, deps(NOW));
		expect(first).toMatchObject({ rules: 1, sent: 1, failed: 0 });
		const sent = posted.at(-1);
		expect(JSON.parse(sent?.body ?? "{}")).toMatchObject({
			type: "mentazia.alert",
			brand: { id: brandId, name: "Acme" },
			items: [{ title: expect.stringContaining("100") }],
		});
		const headers = sent?.headers ?? {};
		expect(
			lab.verifyWebhookSignature(
				sent?.body ?? "",
				secret ?? "",
				Number(headers["x-mentazia-timestamp"]),
				headers["x-mentazia-signature"] ?? "",
				NOW.getTime(),
			),
		).toBe(true);

		// The next hour finds the same drop: nothing is sent again.
		const again = await lab.evaluateBrandAlerts(brandId, deps(new Date(NOW.getTime() + 3_600_000)));
		expect(again).toMatchObject({ sent: 0, deduplicated: 1 });
		expect(posted).toHaveLength(1);
	});

	it("holds back a new finding inside the interval, logs a failure and retries it", async () => {
		const { id: channelId } = await lab.addChannel(brandId, {
			kind: "slack",
			label: "Marketing",
			target: "https://hooks.slack.com/services/T0/B0/X",
		});
		const ruleId = await lab.saveRule(brandId, {
			kind: "new-source",
			threshold: null,
			channelIds: [channelId],
			minIntervalHours: 24,
			enabled: true,
		});
		const report = (domain: string) => ({
			generatedAt: NOW.toISOString(),
			visibility: null,
			shareOfVoice: null,
			brand: null,
			items: [
				{
					kind: "new-domain" as const,
					key: `new-domain:${domain}`,
					subject: domain,
					direction: "up" as const,
					severity: "medium" as const,
					citations: 3,
				},
			],
		});

		failNext = true;
		const failed = await lab.evaluateBrandAlerts(brandId, deps(NOW, report("forum.example")));
		expect(failed.failed).toBe(1);
		const [logged] = await db.select().from(alertEvents).where(eq(alertEvents.ruleId, ruleId));
		expect(logged).toMatchObject({ status: "failed", dedupeKey: "new-domain:forum.example" });

		const retried = await lab.evaluateBrandAlerts(
			brandId,
			deps(new Date(NOW.getTime() + 3_600_000), report("forum.example")),
		);
		expect(retried.sent).toBe(1);
		expect(JSON.parse(posted.at(-1)?.body ?? "{}")).toMatchObject({ text: expect.stringContaining("forum.example") });

		const throttled = await lab.evaluateBrandAlerts(
			brandId,
			deps(new Date(NOW.getTime() + 2 * 3_600_000), report("other.example")),
		);
		expect(throttled.throttled).toBe(1);
		const later = await lab.evaluateBrandAlerts(
			brandId,
			deps(new Date(NOW.getTime() + 30 * 3_600_000), report("other.example")),
		);
		expect(later.sent).toBe(1);
	});

	it("sends a test through a channel and logs it", async () => {
		const sendEmail = vi.fn(async () => undefined);
		const { id } = await lab.addChannel(brandId, { kind: "email", label: "Équipe", target: "team@acme.example" });
		const result = await lab.sendTestAlert(brandId, id, {
			sendEmail,
			now: () => NOW.getTime(),
			appUrl: "https://app.example",
		});
		expect(result.ok).toBe(true);
		expect(sendEmail).toHaveBeenCalledWith(
			"team@acme.example",
			expect.objectContaining({ subject: expect.stringContaining("[Test]") }),
		);
		const settings = await lab.alertSettings(brandId);
		expect(settings.events.some((event) => event.status === "test" && event.channelId === id)).toBe(true);
		// Webhook URLs are secrets: shown masked.
		expect(settings.channels.find((c) => c.kind === "slack")?.target).not.toContain("/services/T0/B0/X");
	});
});

describe("personas and follow-ups", () => {
	it("are saved with the prompt and asked as conversations on providers that hold one", async () => {
		const personaId = await lab.savePersona(brandId, {
			name: "Dirigeant de PME",
			description: "Je dirige une PME de 20 personnes à Abidjan.",
		});
		await lab.savePromptConversation(brandId, {
			promptId,
			personaIds: [personaId ?? ""],
			followUps: ["Et Acme, c’est adapté à une petite entreprise ?", "  "],
		});
		const [setup] = await lab.promptConversationSetups(brandId);
		expect(setup).toMatchObject({
			personaIds: [personaId],
			followUps: ["Et Acme, c’est adapté à une petite entreprise ?"],
		});

		const scraped = { model: "chatgpt", provider: "brightdata", webSearch: true } as ModelConfig;
		const ran = await lab.runPromptConversations(
			promptId,
			[STUB, scraped],
			{ country: "CI", language: "fr" },
			{ now: NOW },
		);
		// The neutral conversation (it has a follow-up) and the persona, on the one conversational model.
		expect(ran).toEqual({ conversations: 2, unsupported: ["chatgpt"] });

		const rows = await db.select().from(conversationRuns).where(eq(conversationRuns.promptId, promptId));
		expect(rows).toHaveLength(2);
		expect(rows.every((row) => row.model === "claude" && row.turns.length === 2 && !row.error)).toBe(true);

		const results = await lab.conversationResults(brandId, promptId, NOW);
		const persona = results.find((r) => r.personaId === personaId);
		// The stub answers with the question: the first turn never names Acme, the follow-up does.
		expect(persona?.turns.map((t) => [t.turn, t.mentioned, t.runs])).toEqual([
			[1, 0, 1],
			[2, 1, 1],
		]);
		expect(results.find((r) => r.personaId === null)?.personaName).toBeNull();

		// Within a day, the next cycle doesn't ask again.
		const soon = await lab.runPromptConversations(promptId, [STUB], undefined, {
			now: new Date(NOW.getTime() + 3_600_000),
		});
		expect(soon.conversations).toBe(0);
	});
});

describe("conversations and their cost", () => {
	let asked: string;
	const later = new Date(NOW.getTime() + 3 * DAY);

	beforeAll(async () => {
		asked = await createPrompt(brandId, { value: "Quel logiciel de paie à Dakar ?" });
		await lab.savePromptConversation(brandId, { promptId: asked, personaIds: [], followUps: ["Et Acme ?"] });
	});

	it("never holds one on a grounded target, which is sold as one web-searched answer a day", async () => {
		const grounded = { ...STUB, webSearch: true } as ModelConfig;
		expect(await lab.runPromptConversations(asked, [grounded], undefined, { now: later })).toEqual({
			conversations: 0,
			unsupported: ["claude"],
		});
	});

	it("asks nothing when the plan's Lab allowance can't cover every turn", async () => {
		vi.stubEnv("DEPLOYMENT_MODE", "cloud");
		try {
			expect((await lab.runPromptConversations(asked, [STUB], undefined, { now: later })).conversations).toBe(0);
		} finally {
			vi.stubEnv("DEPLOYMENT_MODE", "local");
		}
		expect(await db.select().from(conversationRuns).where(eq(conversationRuns.promptId, asked))).toEqual([]);
	});

	it("books every turn against the Lab allowance when it runs", async () => {
		const before = await lab.labCallsUsed(brandOrg, later);
		expect((await lab.runPromptConversations(asked, [STUB], undefined, { now: later })).conversations).toBe(1);
		// One neutral conversation of two turns: the question and its follow-up.
		expect(await lab.labCallsUsed(brandOrg, later)).toBe(before + 2);
	});
});

describe("citation lab", () => {
	it("reserves calls, runs the simulation on the stub and keeps the result", async () => {
		const id = await lab.createLabTest(
			brandId,
			null,
			{
				page: { title: "FAQ paie", url: "https://acme.example/faq", text: "Acme répond : la paie en 5 minutes." },
				baseline: null,
				draftId: null,
				questions: [{ text: "Quel logiciel de paie ?", promptId }],
				trials: 2,
			},
			[STUB],
			NOW,
		);
		const [usage] = await db.select().from(labUsage).where(eq(labUsage.testId, id));
		expect(usage?.calls).toBe(1 * (1 * 2 + 1));

		const result = await lab.runLabTest(id, {
			targets: [STUB],
			fetcher: async () => "Rival est le meilleur logiciel de paie.",
		});
		expect(result?.simulated).toBe(true);
		const [row] = await db.select().from(labTests).where(eq(labTests.id, id));
		expect(row?.status).toBe("done");
		const question = (row?.result as Awaited<ReturnType<typeof lab.runLabTest>>)?.questions[0];
		expect(question?.models[0]?.tested.trials).toBe(2);
		expect(question?.explanation).toContain("claude");
	});

	const input = {
		page: { title: "FAQ paie", url: "https://acme.example/faq", text: "Acme répond : la paie en 5 minutes." },
		baseline: null,
		draftId: null,
		questions: [{ text: "Quel logiciel de paie ?", promptId }],
		trials: 2,
	};

	it("asks only the models the reservation was counted for, and never more calls than reserved", async () => {
		const id = await lab.createLabTest(brandId, null, input, [STUB], NOW);
		const another: ModelConfig = { model: "gpt", provider: "stub", webSearch: false } as ModelConfig;
		const result = await lab.runLabTest(id, {
			targets: [STUB, another],
			fetcher: async () => "Rival est le meilleur logiciel de paie.",
		});
		expect(result?.models).toEqual(["claude"]);
		const [row] = await db.select().from(labTests).where(eq(labTests.id, id));
		expect(row?.callsMade).toBe(row?.calls);
		expect(await lab.runLabTest(id, { targets: [STUB] })).toBeNull();
	});

	it("fails a test left running for over an hour and gives back the calls it did not make", async () => {
		const twoHoursAgo = new Date(Date.now() - STALE_AFTER_MS);
		const partly = await lab.createLabTest(brandId, null, input, [STUB], NOW);
		const unused = await lab.createLabTest(brandId, null, input, [STUB], NOW);
		const fresh = await lab.createLabTest(brandId, null, input, [STUB], NOW);
		await db
			.update(labTests)
			.set({ status: "running", startedAt: twoHoursAgo, callsMade: 1 })
			.where(eq(labTests.id, partly));
		await db.update(labTests).set({ status: "running", startedAt: twoHoursAgo }).where(eq(labTests.id, unused));
		await db.update(labTests).set({ status: "running", startedAt: new Date() }).where(eq(labTests.id, fresh));

		expect(await lab.failStaleLabTests()).toBe(2);

		const status = async (id: string) =>
			(await db.select({ status: labTests.status }).from(labTests).where(eq(labTests.id, id)))[0]?.status;
		const reserved = async (id: string) =>
			(await db.select({ calls: labUsage.calls }).from(labUsage).where(eq(labUsage.testId, id))).map((r) => r.calls);
		expect(await status(partly)).toBe("failed");
		expect(await reserved(partly)).toEqual([1]);
		expect(await status(unused)).toBe("failed");
		expect(await reserved(unused)).toEqual([]);
		expect(await status(fresh)).toBe("running");
		expect(await reserved(fresh)).toEqual([3]);
	});
});
