import { createHmac, randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import {
	brandOpportunities,
	brands,
	citations,
	member,
	organization,
	promptRuns,
	prompts,
	rollupPromptRuns,
	user,
} from "@workspace/lib/db/schema";
import { accuracyErrors } from "@workspace/lib/db/schema-facts";
import {
	prospectAudits,
	webhookDeliveries,
	webhookEndpoints,
	webhookEvents,
	webhookPromptStates,
} from "@workspace/lib/db/schema-portfolio";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => ({ method: "GET" }));
const plan = vi.hoisted(() => ({ planKey: "pro" as string | null, unlimited: false }));
const queue = vi.hoisted(() => ({ down: false }));
const features = vi.hoisted(() => ({ canCreateBrands: true }));
/** Holds a conversion right after its brand is created, so a second request can arrive mid-way. */
const gate = vi.hoisted(() => ({ hold: null as Promise<void> | null, breakAfter: false }));

vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => ({ method: request.method }),
	getRequestHeaders: () => new Headers(),
}));
vi.mock("@/lib/auth/server", () => ({ auth: {} }));
vi.mock("@/lib/boss-client", () => ({
	getBoss: async () => ({
		send: vi.fn(async () => {
			if (queue.down) throw new Error("queue unreachable");
			return "job";
		}),
	}),
}));
vi.mock("@/server/onboarding-core", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/server/onboarding-core")>();
	return {
		...actual,
		createBrand: async (input: Parameters<typeof actual.createBrand>[0]) => {
			const created = await actual.createBrand(input);
			if (gate.hold) await gate.hold;
			if (gate.breakAfter) throw new Error("copy failed");
			return created;
		},
	};
});
vi.mock("@workspace/deployment", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@workspace/deployment")>();
	return {
		...actual,
		getDeployment: () => {
			const deployment = actual.getDeployment();
			return { ...deployment, features: { ...deployment.features, ...features } };
		},
	};
});
// Only the quota reads the plan through this module's index; everything else keeps the local deployment's limits.
vi.mock("../../../../../packages/lib/src/entitlements", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@workspace/lib/entitlements")>();
	return {
		...actual,
		getOrgEntitlements: async () => ({ ...(await actual.getOrgEntitlements("x")), ...plan, platformMenu: null }),
	};
});

const helpers = await import("@/lib/auth/helpers");
const { brandAccess, organizationAccess, setMemberBrandScopes, loadPortfolio } = await import(
	"@workspace/lib/portfolio"
);
const prospects = await import("@workspace/lib/portfolio/prospects");
const webhooks = await import("@workspace/lib/portfolio/webhooks");
const { convertProspectToBrand, startProspectAudit, BrandCreationDisabledError, ProspectQueueError } = await import(
	"@/server/portfolio-core"
);

const tag = randomUUID().slice(0, 8);
const ORG_A = `org-a-${tag}`;
const ORG_B = `org-b-${tag}`;
const A1 = `a1-${tag}`;
const A2 = `a2-${tag}`;
const B1 = `b1-${tag}`;
const ADMIN = `admin-${tag}`;
const CLIENT = `client-${tag}`;
const OUTSIDER = `outsider-${tag}`;
const NOW = new Date();
const publicResolver = async () => [{ address: "93.184.216.34", family: 4 }];

async function insertUser(id: string) {
	await db.insert(user).values({ id, name: id, email: `${id}@example.com`, emailVerified: true });
}

beforeAll(async () => {
	await db.insert(organization).values([
		{ id: ORG_A, name: "Agency A", slug: ORG_A, createdAt: NOW },
		{ id: ORG_B, name: "Agency B", slug: ORG_B, createdAt: NOW },
	]);
	await db.insert(brands).values([
		{ id: A1, organizationId: ORG_A, name: "Alpha", website: "https://alpha.example", onboarded: true },
		{ id: A2, organizationId: ORG_A, name: "Beta", website: "https://beta.example", onboarded: true },
		{ id: B1, organizationId: ORG_B, name: "Other", website: "https://other.example", onboarded: true },
	]);
	await Promise.all([ADMIN, CLIENT, OUTSIDER].map(insertUser));
	await db.insert(member).values([
		{ id: `m-admin-${tag}`, organizationId: ORG_A, userId: ADMIN, role: "admin", createdAt: NOW },
		{ id: `m-client-${tag}`, organizationId: ORG_A, userId: CLIENT, role: "client", createdAt: NOW },
		{ id: `m-out-${tag}`, organizationId: ORG_B, userId: OUTSIDER, role: "owner", createdAt: NOW },
	]);
	await setMemberBrandScopes(ORG_A, `m-client-${tag}`, [A1]);

	const [prompt] = await db
		.insert(prompts)
		.values({ brandId: A1, value: "best alpha", systemTags: ["unbranded"] })
		.returning({ id: prompts.id });
	const day = (offset: number) =>
		new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate() - offset, 12));
	const rollup = (offset: number, runs: number, mentioned: number) => ({
		brandId: A1,
		bucket: day(offset),
		promptId: prompt.id,
		model: "chatgpt",
		provider: "",
		webSearchEnabled: false,
		runs,
		brandMentionedRuns: mentioned,
		competitorRuns: 0,
		competitorMentions: 0,
		noMentionRuns: runs - mentioned,
		positiveRuns: 0,
		neutralRuns: 0,
		negativeRuns: 0,
		mixedRuns: 0,
		positionSum: 0,
		positionedRuns: 0,
		fanoutRuns: 0,
		fanoutQueries: 0,
		firstRunAt: day(offset),
		lastRunAt: day(offset),
	});
	await db.insert(rollupPromptRuns).values([rollup(0, 10, 2), rollup(8, 10, 6)]);
});

afterAll(async () => {
	const all = [A1, A2, B1];
	const converted = await db
		.select({ id: brands.id })
		.from(brands)
		.where(inArray(brands.organizationId, [ORG_A, ORG_B]));
	const ids = [...new Set([...all, ...converted.map((row) => row.id)])];
	await db.delete(rollupPromptRuns).where(inArray(rollupPromptRuns.brandId, ids));
	await db.delete(citations).where(inArray(citations.brandId, ids));
	await db.delete(brandOpportunities).where(inArray(brandOpportunities.brandId, ids));
	await db.delete(promptRuns).where(inArray(promptRuns.brandId, ids));
	await db.delete(prompts).where(inArray(prompts.brandId, ids));
	await db.delete(webhookEndpoints).where(inArray(webhookEndpoints.organizationId, [ORG_A, ORG_B]));
	await db.delete(prospectAudits).where(inArray(prospectAudits.organizationId, [ORG_A, ORG_B]));
	await db.execute(`delete from competitors where brand_id in (${ids.map((id) => `'${id}'`).join(",")})`);
	await db.delete(brands).where(inArray(brands.id, ids));
	await db.delete(organization).where(inArray(organization.id, [ORG_A, ORG_B]));
	await db.delete(user).where(inArray(user.id, [ADMIN, CLIENT, OUTSIDER]));
});

/** Makes every insert into `table` fail while `run` runs, as a database failure would. */
async function withFailingInserts(table: "webhook_events" | "webhook_deliveries", run: () => Promise<unknown>) {
	await db.execute(sql`create or replace function fail_test_insert() returns trigger language plpgsql as $$
		begin raise exception 'insert failed'; end; $$`);
	await db.execute(
		sql.raw(
			`create trigger fail_test_insert before insert on ${table} for each row execute function fail_test_insert()`,
		),
	);
	try {
		await run();
	} finally {
		await db.execute(sql.raw(`drop trigger fail_test_insert on ${table}`));
		await db.execute(sql`drop function fail_test_insert()`);
	}
}

describe("brand access and the client role", () => {
	it("opens a client's brands read-only and nothing else", async () => {
		expect(await brandAccess(ADMIN, A2)).toMatchObject({ readOnly: false });
		expect(await brandAccess(CLIENT, A1)).toMatchObject({ readOnly: true });
		expect(await brandAccess(CLIENT, A2)).toBeNull();
		expect(await brandAccess(OUTSIDER, A1)).toBeNull();
		expect(await brandAccess(ADMIN, B1)).toBeNull();
	});

	it("lets a client read its brand but refuses every write and every organization page", async () => {
		request.method = "GET";
		await expect(helpers.requireBrandAccess(CLIENT, A1)).resolves.toBeUndefined();
		await expect(helpers.requireBrandAccess(CLIENT, A2)).rejects.toThrow(/pas accès/);
		await expect(helpers.requireBrandAccess(CLIENT, A1, { write: true })).rejects.toThrow(/lecture seule/);
		await expect(helpers.requireBrandAccess(ADMIN, A1, { write: true })).resolves.toBeUndefined();
		request.method = "POST";
		await expect(helpers.requireBrandAccess(CLIENT, A1)).rejects.toThrow(/lecture seule/);
		await expect(helpers.requireBrandAccess(ADMIN, A1)).resolves.toBeUndefined();
		await expect(helpers.requireOrganization(CLIENT, ORG_A)).rejects.toThrow(/accès client/);
		await expect(helpers.requireOrgAccess(CLIENT, ORG_A)).rejects.toThrow(/accès client/);
		await expect(helpers.requireBrandOrganization(CLIENT, A2)).rejects.toThrow();
		await expect(helpers.requireOrganization(OUTSIDER, ORG_A)).rejects.toThrow(/pas accès/);
		request.method = "GET";
	});

	it("refuses to scope a client to another organization's brand", async () => {
		await expect(setMemberBrandScopes(ORG_A, `m-client-${tag}`, [A1, B1])).rejects.toThrow();
		expect((await organizationAccess(CLIENT, ORG_A))?.brandIds).toEqual([A1]);
	});
});

describe("portfolio", () => {
	it("shows the agency every brand, a client only its own, and nobody another organization's", async () => {
		const full = await loadPortfolio(ORG_A, null, NOW);
		expect(full.brands.map((row) => row.brandId).sort()).toEqual([A1, A2].sort());
		const alpha = full.brands.find((row) => row.brandId === A1);
		expect(alpha?.visibility).toBeCloseTo(0.2);
		expect(alpha?.visibilityDelta).toBe(-40);
		expect(alpha?.risk.reasons).toContain("visibility-drop");

		const client = await organizationAccess(CLIENT, ORG_A);
		const scoped = await loadPortfolio(ORG_A, client?.brandIds ?? [], NOW);
		expect(scoped.brands.map((row) => row.brandId)).toEqual([A1]);

		const smuggled = await loadPortfolio(ORG_A, [A1, B1], NOW);
		expect(smuggled.brands.map((row) => row.brandId)).toEqual([A1]);
		expect(await organizationAccess(OUTSIDER, ORG_A)).toBeNull();
	});
});

describe("daily series for the API and Looker Studio", () => {
	it("sums every model into one row a day, or filters one model", async () => {
		const { loadDailySeries } = await import("@workspace/lib/agency");
		const from = new Date(NOW.getTime() - 10 * 86_400_000);
		const to = new Date(NOW.getTime() + 86_400_000);
		const summed = await loadDailySeries(A1, from, to, { byModel: false });
		expect(summed.map((point) => [point.model, point.runs, point.mentions])).toEqual([
			["all", 10, 6],
			["all", 10, 2],
		]);
		expect(await loadDailySeries(A1, from, to, { model: "gemini" })).toEqual([]);
		expect((await loadDailySeries(A1, from, to, { model: "chatgpt" })).length).toBe(2);
	});
});

describe("pitch audits", () => {
	let prospectId: string;

	it("counts against the monthly quota, gives a failed audit back and allows one winner for the last slot", async () => {
		plan.planKey = "pro";
		const input = { name: "Gamma", website: "https://gamma.example", country: "CI" };
		const first = await prospects.createProspect(ORG_A, input, ADMIN);
		prospectId = first.id;
		await prospects.createProspect(ORG_A, input, ADMIN);
		const failed = await prospects.createProspect(ORG_A, input, ADMIN);
		await expect(prospects.createProspect(ORG_A, input, ADMIN)).rejects.toMatchObject({ code: "quota" });
		await db.update(prospectAudits).set({ status: "failed" }).where(eq(prospectAudits.id, failed.id));
		const race = await Promise.allSettled([
			prospects.createProspect(ORG_A, input, ADMIN),
			prospects.createProspect(ORG_A, input, ADMIN),
		]);
		expect(race.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
		expect((await prospects.prospectQuota(ORG_A)).remaining).toBe(0);
		plan.planKey = "starter";
		await expect(prospects.createProspect(ORG_B, input, OUTSIDER)).rejects.toMatchObject({ code: "quota" });
		plan.planKey = "pro";
	});

	it("never shows one organization's audits to another", async () => {
		expect((await prospects.listProspects(ORG_B)).length).toBe(0);
		await expect(prospects.getProspect(ORG_B, prospectId)).rejects.toMatchObject({ code: "not-found" });
		await expect(prospects.shareProspect(ORG_B, prospectId)).rejects.toMatchObject({ code: "not-found" });
	});

	it("keeps a deleted audit in the month's count, out of every list and away from the worker", async () => {
		const before = await prospects.prospectQuota(ORG_A);
		const victim = (await prospects.listProspects(ORG_A)).find(
			(row) => row.id !== prospectId && row.status === "pending",
		);
		if (!victim) throw new Error("fixture: a second pending audit");
		await prospects.deleteProspect(ORG_A, victim.id);
		expect((await prospects.prospectQuota(ORG_A)).used).toBe(before.used);
		expect((await prospects.listProspects(ORG_A)).map((row) => row.id)).not.toContain(victim.id);
		await expect(prospects.getProspect(ORG_A, victim.id)).rejects.toMatchObject({ code: "not-found" });
		await expect(prospects.deleteProspect(ORG_A, victim.id)).rejects.toMatchObject({ code: "not-found" });
		expect(await prospects.runProspectAudit(victim.id, {} as never)).toBe("skipped");
	});

	it("gives the slot back when the audit can't be queued, and refuses audits where brands can't be added", async () => {
		const input = { name: "Queue", website: "https://queue.example" };
		const before = await prospects.prospectQuota(ORG_B);
		queue.down = true;
		await expect(startProspectAudit(ORG_B, input, OUTSIDER)).rejects.toBeInstanceOf(ProspectQueueError);
		queue.down = false;
		expect((await prospects.prospectQuota(ORG_B)).used).toBe(before.used);
		const [failed] = await prospects.listProspects(ORG_B);
		expect(failed.status).toBe("failed");

		features.canCreateBrands = false;
		await expect(startProspectAudit(ORG_B, input, OUTSIDER)).rejects.toBeInstanceOf(BrandCreationDisabledError);
		await expect(convertProspectToBrand(ORG_A, prospectId)).rejects.toBeInstanceOf(BrandCreationDisabledError);
		features.canCreateBrands = true;
		expect((await prospects.prospectQuota(ORG_B)).used).toBe(before.used);
	});

	it("fails audits a lost job or a dead worker left behind, and only those", async () => {
		const old = new Date(NOW.getTime() - 2 * 3_600_000);
		const rows = await db
			.insert(prospectAudits)
			.values([
				{ organizationId: ORG_B, name: "Lost", website: "https://lost.example", createdAt: old },
				{ organizationId: ORG_B, name: "Dead", website: "https://dead.example", status: "running", startedAt: old },
				{ organizationId: ORG_B, name: "Fresh", website: "https://fresh.example", createdAt: NOW },
			])
			.returning({ id: prospectAudits.id, name: prospectAudits.name });
		await prospects.failStaleProspects(NOW);
		const after = await db
			.select({ name: prospectAudits.name, status: prospectAudits.status })
			.from(prospectAudits)
			.where(
				inArray(
					prospectAudits.id,
					rows.map((row) => row.id),
				),
			);
		expect(Object.fromEntries(after.map((row) => [row.name, row.status]))).toEqual({
			Lost: "failed",
			Dead: "failed",
			Fresh: "pending",
		});
	});

	it("runs once with the given competitors, then shares a link that expires", async () => {
		const outcome = await prospects.runProspectAudit(prospectId, {
			analyzer: {
				analyze: async (text) => ({
					brandMentioned: (text ?? "").includes("Gamma"),
					competitorsMentioned: (text ?? "").includes("Delta") ? ["Delta"] : [],
					assessments: null,
				}),
			},
			scrapeTargets: [
				{ model: "chatgpt", provider: "openai-api", webSearch: false } as never,
				{ model: "claude", provider: "anthropic-api", webSearch: false } as never,
			],
			getProvider: (provider) => ({
				run: async () => ({
					rawOutput:
						provider === "openai-api"
							? { output_text: "Try Gamma or Delta", output: [] }
							: { content: [{ type: "text", text: "Delta is best" }] },
					webQueries: [],
				}),
			}),
			analyzeBrand: async () => ({
				competitors: [{ name: "Delta", domains: ["delta.example"], aliases: [] }] as never,
				suggestedPrompts: [{ prompt: "best gamma alternative" }, { prompt: "top firm" }] as never,
			}),
		});
		expect(outcome).toBe("completed");
		const row = await prospects.getProspect(ORG_A, prospectId);
		expect(row.summary?.answers).toBe(4);
		expect(row.prompts).toEqual(["best gamma alternative", "top firm"]);
		expect(await prospects.runProspectAudit(prospectId, {} as never)).toBe("skipped");

		const { token } = await prospects.shareProspect(ORG_A, prospectId, 7, NOW);
		expect((await prospects.resolveProspectShare(token, NOW))?.id).toBe(prospectId);
		expect(await prospects.resolveProspectShare(token, new Date(NOW.getTime() + 8 * 86_400_000))).toBeNull();
		expect(await prospects.resolveProspectShare(`${token.slice(0, -1)}x`, NOW)).toBeNull();
		await prospects.revokeProspectShare(ORG_A, prospectId);
		expect(await prospects.resolveProspectShare(token, NOW)).toBeNull();
	});

	it("undoes a conversion that fails half-way: no stray brand, and the audit can be converted again", async () => {
		gate.breakAfter = true;
		await expect(convertProspectToBrand(ORG_A, prospectId)).rejects.toThrow(/copy failed/);
		gate.breakAfter = false;
		const stray = await db
			.select({ id: brands.id })
			.from(brands)
			.where(and(eq(brands.organizationId, ORG_A), eq(brands.name, "Gamma")));
		expect(stray).toEqual([]);
		expect((await prospects.getProspect(ORG_A, prospectId)).status).toBe("completed");
	});

	it("undoes a conversion even after the worker has already cited and analyzed the new brand", async () => {
		const realInsert = db.insert.bind(db);
		// The worker runs a prompt as soon as the brand exists; then copying the audit's answers fails.
		const spy = vi.spyOn(db, "insert").mockImplementation(((table: Parameters<typeof db.insert>[0]) => {
			if (table !== promptRuns) return realInsert(table);
			return {
				values: (rows: (typeof promptRuns.$inferInsert)[]) => ({
					returning: async () => {
						const [first] = rows;
						const [run] = await realInsert(promptRuns).values(first).returning();
						await realInsert(citations).values({
							promptRunId: run.id,
							promptId: run.promptId,
							brandId: run.brandId,
							model: run.model,
							url: "https://media.example/gamma",
							domain: "media.example",
							citationIndex: 0,
							createdAt: run.createdAt,
						});
						await realInsert(brandOpportunities).values({ brandId: run.brandId, report: {} });
						throw new Error("copy failed after the worker wrote");
					},
				}),
			};
		}) as unknown as typeof db.insert);
		try {
			await expect(convertProspectToBrand(ORG_A, prospectId)).rejects.toThrow(/after the worker wrote/);
		} finally {
			spy.mockRestore();
		}
		const stray = await db
			.select({ id: brands.id })
			.from(brands)
			.where(and(eq(brands.organizationId, ORG_A), eq(brands.name, "Gamma")));
		expect(stray).toEqual([]);
		expect((await prospects.getProspect(ORG_A, prospectId)).status).toBe("completed");
	});

	it("converts into a tracked brand that keeps the audit's answers, once, even when asked again mid-way", async () => {
		const gammas = () =>
			db
				.select({ id: brands.id })
				.from(brands)
				.where(and(eq(brands.organizationId, ORG_A), eq(brands.name, "Gamma")));
		let open = () => {};
		gate.hold = new Promise((resolve) => {
			open = resolve;
		});
		const first = convertProspectToBrand(ORG_A, prospectId);
		// The brand is written under the organization's quota lock and appears when that commits.
		await vi.waitFor(async () => expect((await prospects.getProspect(ORG_A, prospectId)).status).toBe("converting"));
		const settled = Promise.allSettled([first, convertProspectToBrand(ORG_A, prospectId)]);
		await new Promise((resolve) => setTimeout(resolve, 200));
		gate.hold = null;
		open();
		const race = await settled;
		const won = race.flatMap((outcome) => (outcome.status === "fulfilled" ? [outcome.value] : []));
		expect(won).toHaveLength(1);
		expect(await gammas()).toHaveLength(1);
		const { brandId, copiedRuns } = won[0];
		expect(copiedRuns).toBe(4);
		const [brand] = await db.select().from(brands).where(eq(brands.id, brandId));
		expect(brand.organizationId).toBe(ORG_A);
		expect(brand.aiCountry).toBe("CI");
		const runs = await db.select().from(promptRuns).where(eq(promptRuns.brandId, brandId));
		expect(runs).toHaveLength(4);
		await expect(convertProspectToBrand(ORG_A, prospectId)).rejects.toThrow();
		await expect(convertProspectToBrand(ORG_B, prospectId)).rejects.toMatchObject({ code: "not-found" });
	});
});

describe("organization webhooks", () => {
	let endpointId: string;
	let secret: string;

	it("accepts only public https addresses and the organization's own brands", async () => {
		const input = { label: "Zap", url: "https://hooks.example.com/catch/1", events: ["alert.created"], brandIds: [] };
		await expect(
			webhooks.createEndpoint(ORG_A, { ...input, url: "http://hooks.example.com/x" }, ADMIN, {
				resolve: publicResolver,
			}),
		).rejects.toMatchObject({ code: "url" });
		await expect(
			webhooks.createEndpoint(ORG_A, input, ADMIN, { resolve: async () => [{ address: "10.0.0.5", family: 4 }] }),
		).rejects.toMatchObject({ code: "address" });
		await expect(
			webhooks.createEndpoint(ORG_A, { ...input, brandIds: [B1] }, ADMIN, { resolve: publicResolver }),
		).rejects.toMatchObject({ code: "brands" });
		await expect(
			webhooks.createEndpoint(ORG_A, { ...input, events: ["nope"] }, ADMIN, { resolve: publicResolver }),
		).rejects.toMatchObject({ code: "events" });
		const created = await webhooks.createEndpoint(
			ORG_A,
			input,
			ADMIN,
			{ resolve: publicResolver },
			new Date(NOW.getTime() - 60_000),
		);
		endpointId = created.endpoint.id;
		secret = created.secret;
		expect(secret).toMatch(/^whsec_/);
		await expect(webhooks.getEndpoint(ORG_B, endpointId)).rejects.toMatchObject({ code: "not-found" });
		await expect(webhooks.deleteEndpoint(ORG_B, endpointId)).rejects.toMatchObject({ code: "not-found" });
		expect(await webhooks.listEndpoints(ORG_B)).toEqual([]);
	});

	it("announces a new alert once and delivers it signed", async () => {
		await db.insert(accuracyErrors).values({
			brandId: A1,
			fingerprint: `fp-${tag}`,
			factLabel: "Opening hours",
			category: "hours",
			expected: "9-18",
			stated: "8-17",
			firstSeenAt: NOW,
			lastSeenAt: NOW,
		});
		const later = new Date(NOW.getTime() + 1_000);
		expect(await webhooks.scanOrganization(ORG_A, later)).toBeGreaterThanOrEqual(1);
		expect(await webhooks.scanOrganization(ORG_A, new Date(later.getTime() + 1_000))).toBe(0);

		const sent: { body: string; headers: Record<string, string> }[] = [];
		const result = await webhooks.deliverDue({
			checkUrl: async () => undefined,
			send: async (_url, init) => {
				sent.push({ body: String(init.body), headers: init.headers ?? {} });
				return { status: 200, headers: new Headers(), body: "" };
			},
			now: () => new Date(later.getTime() + 5_000),
		});
		expect(result.sent).toBeGreaterThanOrEqual(1);
		const delivery = sent.find((entry) => JSON.parse(entry.body).data.source === "accuracy");
		expect(delivery).toBeDefined();
		const payload = JSON.parse(delivery?.body ?? "{}");
		expect(payload).toMatchObject({ type: "alert.created", organizationId: ORG_A, brand: { id: A1, name: "Alpha" } });
		const [, t, v1] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(delivery?.headers["x-mentazia-signature"] ?? "") ?? [];
		expect(v1).toBe(createHmac("sha256", secret).update(`${t}.${delivery?.body}`).digest("hex"));
	});

	it("never stores an event without its deliveries, so a failed scan is redone", async () => {
		await db.insert(accuracyErrors).values({
			brandId: A1,
			fingerprint: `fp-tx-${tag}`,
			factLabel: "Phone",
			category: "contact",
			expected: "1",
			stated: "2",
			firstSeenAt: new Date(NOW.getTime() + 3_000),
			lastSeenAt: new Date(NOW.getTime() + 3_000),
		});
		const at = new Date(NOW.getTime() + 4_000);
		await withFailingInserts("webhook_deliveries", () =>
			expect(webhooks.scanOrganization(ORG_A, at)).rejects.toThrow(/Failed query/),
		);
		expect(await webhooks.scanOrganization(ORG_A, new Date(at.getTime() + 1_000))).toBeGreaterThanOrEqual(1);
		const queued = await db
			.select()
			.from(webhookDeliveries)
			.where(and(eq(webhookDeliveries.endpointId, endpointId), eq(webhookDeliveries.status, "pending")));
		expect(queued.length).toBeGreaterThanOrEqual(1);
		await webhooks.deliverDue({
			checkUrl: async () => undefined,
			send: async () => ({ status: 200, headers: new Headers(), body: "" }),
			now: () => new Date(at.getTime() + 5_000),
		});
	});

	it("retries with growing delays and switches a dead endpoint off", async () => {
		const failing = {
			checkUrl: async () => undefined,
			send: async () => ({ status: 500, headers: new Headers(), body: "down" }),
		};
		await db
			.update(webhookEndpoints)
			.set({
				consecutiveFailures: webhooks.DISABLE_AFTER_FAILURES - 2,
				lastSuccessAt: new Date(NOW.getTime() - webhooks.DISABLE_AFTER_SILENCE_MS - 60_000),
			})
			.where(eq(webhookEndpoints.id, endpointId));
		await db.insert(accuracyErrors).values({
			brandId: A1,
			fingerprint: `fp2-${tag}`,
			factLabel: "Address",
			category: "address",
			expected: "a",
			stated: "b",
			firstSeenAt: new Date(NOW.getTime() + 10_000),
			lastSeenAt: new Date(NOW.getTime() + 10_000),
		});
		const t0 = new Date(NOW.getTime() + 20_000);
		await webhooks.scanOrganization(ORG_A, t0);
		await webhooks.deliverDue({ ...failing, now: () => t0 });
		const [pending] = await db
			.select()
			.from(webhookDeliveries)
			.where(eq(webhookDeliveries.endpointId, endpointId))
			.orderBy(webhookDeliveries.createdAt);
		const retry = (await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.status, "pending"))).find(
			(row) => row.endpointId === endpointId,
		);
		expect(pending).toBeDefined();
		expect(retry?.attempts).toBe(1);
		expect(retry?.nextAttemptAt?.getTime()).toBe(t0.getTime() + webhooks.RETRY_DELAYS_MS[0]);

		const t1 = new Date(t0.getTime() + webhooks.RETRY_DELAYS_MS[0] + 1);
		await webhooks.deliverDue({ ...failing, now: () => t1 });
		const [endpoint] = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, endpointId));
		expect(endpoint.enabled).toBe(false);
		expect(endpoint.disabledReason).toBe("too-many-failures");
		const left = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.endpointId, endpointId));
		expect(left.some((row) => row.status === "pending")).toBe(false);

		const summary = await webhooks.updateEndpoint(ORG_A, endpointId, { enabled: true });
		expect(summary).toMatchObject({ enabled: true, consecutiveFailures: 0 });
	});

	it("logs a test send without counting it as a failure", async () => {
		const endpoint = await webhooks.getEndpoint(ORG_A, endpointId);
		const result = await webhooks.sendTestEvent(endpoint, {
			checkUrl: async () => undefined,
			send: async () => ({ status: 404, headers: new Headers(), body: "no hook" }),
		});
		expect(result).toMatchObject({ ok: false, status: 404 });
		const [after] = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, endpointId));
		expect(after.consecutiveFailures).toBe(0);
		const log = await webhooks.listWebhookDeliveries(ORG_A, endpointId);
		expect(log.some((entry) => entry.eventType === "ping" && entry.status === "test")).toBe(true);
		expect(await webhooks.listWebhookDeliveries(ORG_B)).toEqual([]);
	});

	const HOUR_MS = 3_600_000;
	const accepting = { checkUrl: async () => undefined };

	async function newErrors(prefix: string, count: number, seenAt: Date): Promise<string[]> {
		const rows = await db
			.insert(accuracyErrors)
			.values(
				Array.from({ length: count }, (_, i) => ({
					brandId: A1,
					fingerprint: `${prefix}-${i}-${tag}`,
					factLabel: `Fact ${i}`,
					category: "other",
					expected: "x",
					stated: "y",
					firstSeenAt: seenAt,
					lastSeenAt: seenAt,
				})),
			)
			.returning({ id: accuracyErrors.id });
		return rows.map((row) => `accuracy:${row.id}`);
	}

	async function announced(keys: string[]): Promise<string[]> {
		const rows = await db
			.select({ key: webhookEvents.dedupeKey })
			.from(webhookEvents)
			.where(and(eq(webhookEvents.organizationId, ORG_A), inArray(webhookEvents.dedupeKey, keys)));
		return rows.map((row) => row.key).sort();
	}

	it("counts a burst of events failing during a short outage once, and keeps the endpoint on", async () => {
		const t = new Date(NOW.getTime() + HOUR_MS);
		const burst = await newErrors("burst", 5, new Date(t.getTime() - 1_000));
		await webhooks.scanOrganization(ORG_A, t);
		expect(await announced(burst)).toEqual([...burst].sort());
		let calls = 0;
		const down = {
			...accepting,
			send: async () => {
				calls += 1;
				return { status: 503, headers: new Headers(), body: "busy" };
			},
		};
		await webhooks.deliverDue({ ...down, now: () => t });
		expect(calls).toBe(1);
		const pending = await db
			.select()
			.from(webhookDeliveries)
			.where(and(eq(webhookDeliveries.endpointId, endpointId), eq(webhookDeliveries.status, "pending")));
		expect(pending).toHaveLength(5);
		expect(pending.reduce((sum, row) => sum + row.attempts, 0)).toBe(1);
		const [endpoint] = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, endpointId));
		expect(endpoint.consecutiveFailures).toBe(1);

		await db
			.update(webhookEndpoints)
			.set({ consecutiveFailures: webhooks.DISABLE_AFTER_FAILURES + 5, lastSuccessAt: new Date(t.getTime() - HOUR_MS) })
			.where(eq(webhookEndpoints.id, endpointId));
		await webhooks.deliverDue({ ...down, now: () => new Date(t.getTime() + 60_000) });
		const [still] = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, endpointId));
		expect(still.enabled).toBe(true);
	});

	it("never sends one delivery twice when two passes run at once", async () => {
		await db.update(webhookEndpoints).set({ consecutiveFailures: 0 }).where(eq(webhookEndpoints.id, endpointId));
		const t = new Date(NOW.getTime() + 3 * HOUR_MS);
		const sent: string[] = [];
		const slow = {
			...accepting,
			send: async (_url: URL, init: { headers?: Record<string, string> }) => {
				sent.push(init.headers?.["x-mentazia-delivery"] ?? "");
				await new Promise((resolve) => setTimeout(resolve, 20));
				return { status: 200, headers: new Headers(), body: "" };
			},
			now: () => t,
		};
		await Promise.all([webhooks.deliverDue(slow), webhooks.deliverDue(slow), webhooks.deliverDue(slow)]);
		expect(sent.length).toBeGreaterThanOrEqual(5);
		expect(new Set(sent).size).toBe(sent.length);
	});

	it("finds an event stamped just before the last scan but saved after it", async () => {
		const scanAt = new Date(NOW.getTime() + 4 * HOUR_MS);
		await webhooks.scanOrganization(ORG_A, scanAt);
		const late = await newErrors("late", 1, new Date(scanAt.getTime() - 30_000));
		await webhooks.scanOrganization(ORG_A, new Date(scanAt.getTime() + 60_000));
		expect(await announced(late)).toEqual(late);
		expect(await webhooks.scanOrganization(ORG_A, new Date(scanAt.getTime() + 120_000))).toBe(0);
	});

	it("keeps a prompt's change for the next scan when storing its event fails", async () => {
		const states = () =>
			db
				.select({ mentioned: webhookPromptStates.mentioned })
				.from(webhookPromptStates)
				.where(eq(webhookPromptStates.brandId, A1));
		expect((await states()).map((row) => row.mentioned)).toEqual([true]);
		await db.update(webhookPromptStates).set({ mentioned: false }).where(eq(webhookPromptStates.brandId, A1));
		const day = new Date(NOW.getTime() + 2 * 86_400_000);
		await withFailingInserts("webhook_events", () =>
			expect(webhooks.scanOrganization(ORG_A, day)).rejects.toThrow(/Failed query/),
		);
		expect((await states()).map((row) => row.mentioned)).toEqual([false]);
		await webhooks.scanOrganization(ORG_A, new Date(day.getTime() + 60_000));
		const won = await db
			.select({ type: webhookEvents.type })
			.from(webhookEvents)
			.where(and(eq(webhookEvents.organizationId, ORG_A), eq(webhookEvents.type, "prompt.won")));
		expect(won).toHaveLength(1);
	});
});
