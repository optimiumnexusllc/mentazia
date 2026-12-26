/**
 * Who may do what, and how often, for the actions that cost money or reach
 * outside Mentazia: brand analysis, site audits, rank checks, public links,
 * prompts and brands counted against the plan.
 */
import { randomUUID } from "node:crypto";
import { MAX_PROMPT_CHARS } from "@workspace/lib/constants";
import { db } from "@workspace/lib/db/db";
import {
	brandKeywordRanks,
	brandKeywords,
	brands,
	member,
	organization,
	prompts,
	user,
} from "@workspace/lib/db/schema";
import { organizationFreePlans } from "@workspace/lib/db/schema-agency";
import { aiCollectSettings } from "@workspace/lib/db/schema-ai-bots";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";

const viewer = vi.hoisted(() => ({ id: "" }));
const queued = vi.hoisted(
	() => [] as { name: string; data: Record<string, unknown>; state: string; createdOn: Date; id: string }[],
);

vi.mock("@tanstack/react-start", () => {
	function builder() {
		let schema: z.ZodTypeAny | undefined;
		const self = {
			validator: (next: z.ZodTypeAny) => {
				schema = next;
				return self;
			},
			handler: (handler: (input: { data: unknown }) => Promise<unknown>) => async (input: { data: unknown }) =>
				handler({ data: schema ? schema.parse(input.data) : input.data }),
		};
		return self;
	}
	return { createServerFn: () => builder() };
});
vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => new Request("http://localhost/_serverFn/x", { method: "POST" }),
	getRequestHeaders: () => new Headers(),
	getCookie: () => undefined,
}));
vi.mock("@/lib/auth/server", () => ({
	auth: {
		api: {
			getSession: async () => ({
				user: { id: viewer.id, email: `${viewer.id}@example.com`, name: viewer.id, role: "user" },
				session: { id: "s" },
			}),
		},
	},
}));
vi.mock("@workspace/deployment", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@workspace/deployment")>();
	return {
		...actual,
		getDeployment: () => {
			const deployment = actual.getDeployment();
			const features = Object.fromEntries(Object.keys(deployment.features).map((key) => [key, key !== "readOnly"]));
			return { ...deployment, features };
		},
	};
});
vi.mock("@/lib/boss-client", () => ({
	getBoss: async () => ({
		send: async (name: string, data: Record<string, unknown>) => {
			const id = randomUUID();
			queued.push({ name, data, state: "completed", createdOn: new Date(Date.now()), id });
			return id;
		},
		findJobs: async (name: string, { data }: { data: { brandId: string } }) =>
			queued.filter((job) => job.name === name && job.data.brandId === data.brandId),
		cancel: async () => undefined,
	}),
}));
const outbound = vi.fn(async (_url: unknown, _init?: unknown) => new Response("{}", { status: 500 }));
vi.stubGlobal("fetch", outbound);

const { startAnalyzeBrandFn } = await import("@/server/onboarding");
const { auditBrandSite } = await import("@/server/site-audit");
const { getAiTrafficFn } = await import("@/server/ai-traffic-fn");
const { rotateBadgeTokenFn, setBadgeEnabledFn } = await import("@/server/badge-fn");
const { runIndexNowFn, setupIndexNowFn } = await import("@/server/search-engines-fn");
const { revokeProspectShareFn, shareProspectFn } = await import("@/server/portfolio-fn");
const { updatePromptsFn } = await import("@/server/prompts");
const { createBrandInOrgFn, updateBrandFn, updateCompetitors } = await import("@/server/brands");
const { savePromptConversationFn } = await import("@/server/lab-fn");
const { addKeywordsFn, checkRanksFn, removeKeywordsFn, syncBacklinksFn } = await import("@/server/seo-data-fn");
const { ANALYZE_BRAND_RUNS_PER_DAY } = await import("@workspace/lib/constants");

const TAG_CHARS = 8;
const MINUTE_MS = 60_000;
const tag = randomUUID().slice(0, TAG_CHARS);
const ORG = `org-al-${tag}`;
const BRAND = `brand-al-${tag}`;
const FREE_ORG = `org-al-free-${tag}`;
const FREE_BRANDS = [`brand-al-f1-${tag}`, `brand-al-f2-${tag}`];
const ADMIN = `admin-al-${tag}`;
const MEMBER = `member-al-${tag}`;
const SITE = "https://acme.example";
const WEBHOOK = "https://hooks.example.com/catch/12345/secret-path";

async function failure(promise: Promise<unknown>): Promise<string> {
	return promise.then(
		() => "accepted",
		(error: unknown) => (error instanceof Error ? error.message : String(error)),
	);
}

function as(id: string) {
	viewer.id = id;
}

/** Cloud billing for the test's body only: every other test runs self-hosted, where nothing is metered. */
async function inCloud<T>(work: () => Promise<T>): Promise<T> {
	vi.stubEnv("DEPLOYMENT_MODE", "cloud");
	try {
		return await work();
	} finally {
		vi.stubEnv("DEPLOYMENT_MODE", "local");
	}
}

beforeAll(async () => {
	vi.stubEnv("DEPLOYMENT_MODE", "local");
	await db
		.insert(user)
		.values([ADMIN, MEMBER].map((id) => ({ id, name: id, email: `${id}@example.com`, emailVerified: true })));
	await db.insert(organization).values([
		{ id: ORG, name: "Acme", slug: ORG, createdAt: new Date() },
		{ id: FREE_ORG, name: "Free", slug: FREE_ORG, createdAt: new Date() },
	]);
	await db.insert(member).values([
		{ id: `m-${ADMIN}`, organizationId: ORG, userId: ADMIN, role: "admin", createdAt: new Date() },
		{ id: `m-${MEMBER}`, organizationId: ORG, userId: MEMBER, role: "member", createdAt: new Date() },
		{ id: `m-f-${ADMIN}`, organizationId: FREE_ORG, userId: ADMIN, role: "owner", createdAt: new Date() },
	]);
	await db.insert(brands).values({ id: BRAND, organizationId: ORG, name: "Acme", website: SITE, onboarded: true });
	await db
		.insert(aiCollectSettings)
		.values({ brandId: BRAND, siteId: `site-${tag}`, webhookUrl: WEBHOOK, webhookSecret: "sealed" });
});

afterAll(async () => {
	await db.delete(organizationFreePlans).where(eq(organizationFreePlans.organizationId, FREE_ORG));
	const created = (
		await db
			.select({ id: brands.id })
			.from(brands)
			.where(inArray(brands.organizationId, [ORG, FREE_ORG]))
	).map((row) => row.id);
	await db.delete(brandKeywordRanks).where(inArray(brandKeywordRanks.brandId, created));
	await db.delete(brandKeywords).where(inArray(brandKeywords.brandId, created));
	await db.delete(prompts).where(inArray(prompts.brandId, created));
	await db.delete(brands).where(inArray(brands.id, created));
	await db.delete(organization).where(inArray(organization.id, [ORG, FREE_ORG]));
	await db.delete(user).where(inArray(user.id, [ADMIN, MEMBER]));
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("brand analysis", () => {
	it("reads the brand's own site, whatever address the caller sends", async () => {
		as(MEMBER);
		await startAnalyzeBrandFn({ data: { brandId: BRAND, website: "https://elsewhere.example/?n=0" } });
		expect(queued.at(-1)?.data).toMatchObject({ brandId: BRAND, website: SITE, brandName: "Acme" });
	});

	it("refuses a second start while the first is a moment old, even for another address", async () => {
		as(MEMBER);
		queued.length = 0;
		const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * MINUTE_MS);
		try {
			const outcomes = await Promise.all(
				[1, 2].map((n) =>
					failure(startAnalyzeBrandFn({ data: { brandId: BRAND, website: `https://x.example/?n=${n}` } })),
				),
			);
			expect(outcomes.filter((outcome) => outcome === "accepted")).toHaveLength(1);
		} finally {
			clock.mockRestore();
		}
	});

	it("stops at the daily cap, however the address is varied", async () => {
		as(MEMBER);
		queued.length = 0;
		let now = Date.now() + 20 * MINUTE_MS;
		const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
		try {
			const outcomes: string[] = [];
			for (let n = 0; n <= ANALYZE_BRAND_RUNS_PER_DAY; n++) {
				now += MINUTE_MS;
				outcomes.push(
					await failure(startAnalyzeBrandFn({ data: { brandId: BRAND, website: `https://x.example/?n=${n}` } })),
				);
			}
			expect(outcomes.slice(0, ANALYZE_BRAND_RUNS_PER_DAY).every((outcome) => outcome === "accepted")).toBe(true);
			expect(outcomes.at(-1)).toMatch(/aujourd’hui|today/);
			expect(queued).toHaveLength(ANALYZE_BRAND_RUNS_PER_DAY);
		} finally {
			clock.mockRestore();
		}
	});

	it("is refused to an organization without an active plan", async () => {
		as(MEMBER);
		queued.length = 0;
		const outcome = await inCloud(() => failure(startAnalyzeBrandFn({ data: { brandId: BRAND, website: SITE } })));
		expect(outcome).toMatch(/offre active|active plan/);
		expect(queued).toHaveLength(0);
	});

	it("refuses a brand name or address past its length limit", async () => {
		as(MEMBER);
		expect(
			await failure(startAnalyzeBrandFn({ data: { brandId: BRAND, website: `${SITE}/${"a".repeat(2048)}` } })),
		).toMatch(/limited/);
	});
});

describe("site audits on demand", () => {
	it("runs a forced rerun at most once a minute per brand", async () => {
		const audit = vi.fn(async (url: string) => ({ url, score: 1 }) as never);
		await auditBrandSite(BRAND, true, { audit });
		expect(await failure(auditBrandSite(BRAND, true, { audit }))).toMatch(/minute/);
		expect(audit).toHaveBeenCalledTimes(1);
	});
});

describe("the AI traffic alert webhook", () => {
	it("is shown in full to an org admin and only by its host to other members", async () => {
		as(ADMIN);
		expect((await getAiTrafficFn({ data: { brandId: BRAND } })).setup.webhookUrl).toBe(WEBHOOK);
		as(MEMBER);
		const masked = (await getAiTrafficFn({ data: { brandId: BRAND } })).setup.webhookUrl;
		expect(masked).toBe("https://hooks.example.com/…");
	});
});

describe("what reaches outside Mentazia is for org admins", () => {
	it("refuses a member the public badge, IndexNow and pitch links", async () => {
		as(MEMBER);
		const prospect = { organizationId: ORG, prospectId: randomUUID() };
		const outcomes = await Promise.all([
			failure(setBadgeEnabledFn({ data: { brandId: BRAND, enabled: true } })),
			failure(rotateBadgeTokenFn({ data: { brandId: BRAND } })),
			failure(setupIndexNowFn({ data: { brandId: BRAND, enabled: true } })),
			failure(runIndexNowFn({ data: { brandId: BRAND, all: true } })),
			failure(shareProspectFn({ data: { ...prospect, days: 7 } })),
			failure(revokeProspectShareFn({ data: prospect })),
		]);
		for (const outcome of outcomes) expect(outcome).toMatch(/admin/i);
	});

	it("lets an org admin rotate the badge's link", async () => {
		as(ADMIN);
		expect(await rotateBadgeTokenFn({ data: { brandId: BRAND } })).toMatchObject({ canManage: true });
	});
});

describe("lengths of what members store", () => {
	it("refuses a prompt past its length limit, from the editor as from the API", async () => {
		as(MEMBER);
		const long = "x".repeat(MAX_PROMPT_CHARS + 1);
		expect(await failure(updatePromptsFn({ data: { brandId: BRAND, prompts: [{ value: long }] } }))).toMatch(
			/limited to 500/,
		);
		expect(await db.select().from(prompts).where(eq(prompts.brandId, BRAND))).toEqual([]);
	});

	it("refuses brand and competitor fields past their limits", async () => {
		as(MEMBER);
		const outcomes = await Promise.all([
			failure(updateBrandFn({ data: { brandId: BRAND, name: "n".repeat(101) } })),
			failure(updateBrandFn({ data: { brandId: BRAND, aliases: Array.from({ length: 51 }, (_, i) => `a${i}`) } })),
			failure(
				updateCompetitors({
					data: { brandId: BRAND, competitors: [{ name: "Rival", domains: [`${"d".repeat(254)}.example`] }] },
				}),
			),
		]);
		for (const outcome of outcomes) expect(outcome).toMatch(/limited/);
	});
});

describe("the plan's limits, checked under the organization's lock", () => {
	it("lets only one of two brands created at once take a free plan's single brand", async () => {
		await db.insert(organizationFreePlans).values({ organizationId: FREE_ORG, activatedByUserId: ADMIN });
		as(ADMIN);
		const outcomes = await inCloud(() =>
			Promise.all(
				[`One ${tag}`, `Two ${tag}`].map((brandName) =>
					failure(createBrandInOrgFn({ data: { brandName, website: SITE, organizationId: FREE_ORG } })),
				),
			),
		);
		expect(outcomes.filter((outcome) => outcome === "accepted")).toHaveLength(1);
		expect(await db.select().from(brands).where(eq(brands.organizationId, FREE_ORG))).toHaveLength(1);
	});

	it("lets two prompt saves at once take no more than the plan's prompts", async () => {
		const [existing] = await db.select({ id: brands.id }).from(brands).where(eq(brands.organizationId, FREE_ORG));
		await db.insert(brands).values({
			id: FREE_BRANDS[1] as string,
			organizationId: FREE_ORG,
			name: "Second",
			website: SITE,
			onboarded: true,
			createdAt: new Date(Date.now() + MINUTE_MS),
		});
		as(ADMIN);
		const sixEach = (prefix: string) => Array.from({ length: 6 }, (_, i) => ({ value: `${prefix} question ${i}` }));
		const outcomes = await inCloud(() =>
			Promise.all(
				[existing?.id as string, FREE_BRANDS[1] as string].map((brandId) =>
					failure(updatePromptsFn({ data: { brandId, prompts: sixEach(brandId) } })),
				),
			),
		);
		expect(outcomes.filter((outcome) => outcome === "accepted")).toHaveLength(1);
		const saved = await db
			.select({ id: prompts.id })
			.from(prompts)
			.innerJoin(brands, eq(prompts.brandId, brands.id))
			.where(eq(brands.organizationId, FREE_ORG));
		expect(saved).toHaveLength(6);
	});

	it("refuses personas and follow-ups to an organization whose plan has no Lab allowance", async () => {
		as(MEMBER);
		const outcome = await inCloud(() =>
			failure(
				savePromptConversationFn({
					data: { brandId: BRAND, promptId: randomUUID(), personaIds: [], followUps: ["Et Acme ?"] },
				}),
			),
		);
		expect(outcome).toMatch(/allocation du Lab|Lab allowance/);
	});
});

describe("rank checks of new keywords", () => {
	const serp = async (url: unknown) =>
		new Response(
			JSON.stringify({
				status_code: 20000,
				tasks: [{ status_code: 20000, result: [{ items: [] }] }],
				url: String(url),
			}),
		);

	it("check at most once an hour, however keywords are removed and added again", async () => {
		vi.stubEnv("DATAFORSEO_LOGIN", "l");
		vi.stubEnv("DATAFORSEO_PASSWORD", "p");
		outbound.mockImplementation(serp);
		outbound.mockClear();
		as(MEMBER);
		const first = await addKeywordsFn({ data: { brandId: BRAND, text: "crm pme\nlogiciel paie" } });
		expect(first.check).toMatchObject({ checked: 4 });
		const calls = outbound.mock.calls.length;
		const ids = (
			await db.select({ id: brandKeywords.id }).from(brandKeywords).where(eq(brandKeywords.brandId, BRAND))
		).map((row) => row.id);
		await removeKeywordsFn({ data: { brandId: BRAND, ids } });
		const again = await addKeywordsFn({ data: { brandId: BRAND, text: "crm pme\nlogiciel paie" } });
		expect(again).toMatchObject({ added: 2, check: null });
		expect(outbound.mock.calls.length).toBe(calls);
	});

	it("send nothing for an organization without an active plan", async () => {
		outbound.mockClear();
		as(ADMIN);
		const [free] = await db.select({ id: brands.id }).from(brands).where(eq(brands.organizationId, FREE_ORG));
		await db.delete(organizationFreePlans).where(eq(organizationFreePlans.organizationId, FREE_ORG));
		const added = await inCloud(() => addKeywordsFn({ data: { brandId: free?.id as string, text: "crm pme" } }));
		expect(added).toMatchObject({ added: 1, check: null });
		expect(outbound).not.toHaveBeenCalled();
	});

	it("send nothing by hand either, for rank checks and links, without an active plan", async () => {
		const brandId = FREE_BRANDS[1] as string;
		await db
			.insert(brandKeywords)
			.values(Array.from({ length: 10 }, (_, i) => ({ brandId, keyword: `mot ${i}`, source: "manual" })));
		outbound.mockClear();
		as(ADMIN);
		const outcomes = await inCloud(() =>
			Promise.all([
				failure(checkRanksFn({ data: { brandId } })),
				failure(syncBacklinksFn({ data: { brandId } })),
			]),
		);
		for (const outcome of outcomes) expect(outcome).toMatch(/budget de données de recherche|search data budget/i);
		expect(outbound).not.toHaveBeenCalled();
	});

	it("stop a manual link refresh at the month's budget", async () => {
		vi.stubEnv("DEMAND_MONTHLY_BUDGET_USD", "0.01");
		outbound.mockClear();
		as(MEMBER);
		try {
			const outcome = await failure(syncBacklinksFn({ data: { brandId: BRAND } }));
			expect(outcome).toMatch(/budget de données de recherche|search data budget/i);
			expect(outbound).not.toHaveBeenCalled();
		} finally {
			vi.stubEnv("DEMAND_MONTHLY_BUDGET_USD", "");
		}
	});
});
