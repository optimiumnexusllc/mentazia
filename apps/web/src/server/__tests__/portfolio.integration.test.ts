import { createHmac, randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brands, member, organization, promptRuns, prompts, rollupPromptRuns, user } from "@workspace/lib/db/schema";
import { accuracyErrors } from "@workspace/lib/db/schema-facts";
import { prospectAudits, webhookDeliveries, webhookEndpoints } from "@workspace/lib/db/schema-portfolio";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => ({ method: "GET" }));
const plan = vi.hoisted(() => ({ planKey: "pro" as string | null, unlimited: false }));

vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => ({ method: request.method }),
	getRequestHeaders: () => new Headers(),
}));
vi.mock("@/lib/auth/server", () => ({ auth: {} }));
vi.mock("@/lib/boss-client", () => ({ getBoss: async () => ({ send: vi.fn(async () => "job") }) }));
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
const { convertProspectToBrand } = await import("@/server/portfolio-core");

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
	await db.delete(promptRuns).where(inArray(promptRuns.brandId, ids));
	await db.delete(prompts).where(inArray(prompts.brandId, ids));
	await db.delete(webhookEndpoints).where(inArray(webhookEndpoints.organizationId, [ORG_A, ORG_B]));
	await db.delete(prospectAudits).where(inArray(prospectAudits.organizationId, [ORG_A, ORG_B]));
	await db.execute(`delete from competitors where brand_id in (${ids.map((id) => `'${id}'`).join(",")})`);
	await db.delete(brands).where(inArray(brands.id, ids));
	await db.delete(organization).where(inArray(organization.id, [ORG_A, ORG_B]));
	await db.delete(user).where(inArray(user.id, [ADMIN, CLIENT, OUTSIDER]));
});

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
		await expect(helpers.requireBrandAccess(CLIENT, A2)).rejects.toThrow(/No access/);
		request.method = "POST";
		await expect(helpers.requireBrandAccess(CLIENT, A1)).rejects.toThrow(/read-only/);
		await expect(helpers.requireBrandAccess(ADMIN, A1)).resolves.toBeUndefined();
		await expect(helpers.requireOrganization(CLIENT, ORG_A)).rejects.toThrow(/Client access/);
		await expect(helpers.requireOrgAccess(CLIENT, ORG_A)).rejects.toThrow(/Client access/);
		await expect(helpers.requireBrandOrganization(CLIENT, A2)).rejects.toThrow();
		await expect(helpers.requireOrganization(OUTSIDER, ORG_A)).rejects.toThrow(/No access/);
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

	it("converts into a tracked brand that keeps the audit's answers, once", async () => {
		const { brandId, copiedRuns } = await convertProspectToBrand(ORG_A, prospectId);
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

	it("retries with growing delays and switches a dead endpoint off", async () => {
		const failing = {
			checkUrl: async () => undefined,
			send: async () => ({ status: 500, headers: new Headers(), body: "down" }),
		};
		await db
			.update(webhookEndpoints)
			.set({ consecutiveFailures: webhooks.DISABLE_AFTER_FAILURES - 2 })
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
});
