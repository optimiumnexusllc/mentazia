import { db } from "@workspace/lib/db/db";
import {
	brandKeywords,
	brandSearchSnapshots,
	brands,
	competitors,
	prompts,
	rollupCompetitorMentions,
	rollupPromptRuns,
} from "@workspace/lib/db/schema";
import { keywordVolumes } from "@workspace/lib/db/schema-content";
import {
	demandApiCache,
	demandBudget,
	demandPrompts,
	demandSerpFeatures,
	demandTopics,
} from "@workspace/lib/db/schema-demand";
import { DataForSeoError } from "@workspace/lib/search-engines";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { brandDemandSchema } from "@/lib/api/schemas/demand";

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const ranks = await import("@workspace/lib/search-engines/ranks-sync");
const demand = await import("@workspace/lib/demand");
const { brandDemand } = await import("@/server/demand-core");

const NOW = new Date("2026-12-10T05:13:00Z");
const PATHS = {
	ai: "/ai_optimization/ai_keyword_data/keywords_search_volume/live",
	google: "/keywords_data/google_ads/search_volume/live",
	mentions: "/ai_optimization/llm_mentions/search_mentions/live",
	autocomplete: "/serp/google/autocomplete/live/advanced",
	aiMode: "/serp/google/ai_mode/live/advanced",
	organic: "/serp/google/organic/live/advanced",
	bing: "/serp/bing/organic/live/regular",
};

const trend = (base: number) =>
	Array.from({ length: 12 }, (_, index) => ({ year: 2026, month: index + 1, search_volume: base + index * 10 }));

function results(path: string, body: Record<string, unknown>): unknown[] {
	const keywords = (body.keywords as string[] | undefined) ?? [];
	if (path === PATHS.google) {
		return keywords.map((keyword) => ({ keyword, search_volume: 1000, monthly_searches: trend(900) }));
	}
	if (path === PATHS.ai) {
		return [
			{
				items: keywords.map((keyword) => ({
					keyword,
					ai_search_volume: 150,
					ai_monthly_searches: trend(100).map(({ search_volume, ...month }) => ({
						...month,
						ai_search_volume: search_volume,
					})),
				})),
			},
		];
	}
	if (path === PATHS.mentions) {
		return [
			{
				items: [
					{
						question: "quelle banque en ligne ouvre un compte sans frais",
						ai_search_volume: 260,
						sources: [{ domain: "rival.example", url: "https://rival.example/compte" }],
					},
				],
			},
		];
	}
	if (path === PATHS.autocomplete) {
		return [{ items: [{ type: "autocomplete", suggestion: "banque en ligne avis clients" }] }];
	}
	const overview = {
		type: "ai_overview",
		references: [
			{ type: "ai_overview_reference", domain: "rival.example", url: "https://rival.example/a", title: "Rival" },
			{ type: "ai_overview_reference", domain: "acme.example", url: "https://acme.example/b", title: "Acme" },
		],
	};
	const paa = {
		type: "people_also_ask",
		items: [{ type: "people_also_ask_element", title: "Quels documents pour ouvrir un compte en banque en ligne ?" }],
	};
	return [
		{
			items:
				path === PATHS.bing
					? []
					: [overview, paa, { type: "organic", rank_group: 3, domain: "acme.example", url: "https://acme.example/b" }],
		},
	];
}

const calls: string[] = [];
const fetcher = (async (url: string, init: RequestInit) => {
	const path = url.replace("https://api.dataforseo.com/v3", "");
	calls.push(path);
	const [body] = JSON.parse(String(init.body)) as Record<string, unknown>[];
	return new Response(
		JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: results(path, body ?? {}) }] }),
		{ status: 200 },
	);
}) as unknown as typeof fetch;

const BELGIUM = 2056;
let brandId: string;
const promptIds: string[] = [];

async function addPrompt(value: string) {
	const [row] = await db
		.insert(prompts)
		.values({ brandId, value, enabled: true, tags: [], systemTags: [] })
		.returning({ id: prompts.id });
	promptIds.push(row?.id as string);
	return row?.id as string;
}

beforeAll(async () => {
	vi.stubEnv("ONBOARDING_LLM_TARGET", "stub:stub");
	brandId = await createBrand({ name: "Acme", website: "https://acme.example" });
	// A market of its own: keyword volumes are cached per market for every brand, and other suites run alongside.
	await db.update(brands).set({ aiCountry: "BE", aiLanguage: "fr" }).where(eq(brands.id, brandId));
	await clearSharedCaches();
	await db.insert(competitors).values({ brandId, name: "Rival", domains: ["rival.example"] });
	const bank = await addPrompt("Quelle est la meilleure banque en ligne au Sénégal ?");
	await addPrompt("Comment envoyer de l'argent par mobile money ?");
	await db.insert(brandKeywords).values({ brandId, keyword: "banque en ligne", source: "manual" });
	await db.insert(brandSearchSnapshots).values({
		brandId,
		provider: "google",
		data: {
			property: "sc-domain:acme.example",
			performance: {
				startDate: "2026-11-01",
				endDate: "2026-11-28",
				totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
				queries: [{ key: "frais banque en ligne sénégal", clicks: 2, impressions: 280, ctr: 0, position: 8 }],
				pages: [],
			},
		},
	});
	const key = {
		brandId,
		bucket: new Date("2026-12-01T00:00:00Z"),
		promptId: bank,
		model: "chatgpt",
		webSearchEnabled: true,
	};
	await db.insert(rollupPromptRuns).values({
		...key,
		runs: 10,
		brandMentionedRuns: 2,
		competitorRuns: 6,
		competitorMentions: 6,
		noMentionRuns: 2,
		positiveRuns: 0,
		neutralRuns: 2,
		negativeRuns: 0,
		mixedRuns: 0,
		positionSum: 0,
		positionedRuns: 0,
		fanoutRuns: 0,
		fanoutQueries: 0,
		firstRunAt: key.bucket,
		lastRunAt: key.bucket,
	});
	await db.insert(rollupCompetitorMentions).values({
		...key,
		competitorName: "Rival",
		runs: 6,
		positiveRuns: 0,
		neutralRuns: 6,
		negativeRuns: 0,
		mixedRuns: 0,
		positionSum: 0,
		positionedRuns: 0,
	});
});

beforeEach(() => {
	calls.length = 0;
	vi.stubEnv("DATAFORSEO_LOGIN", "l");
	vi.stubEnv("DATAFORSEO_PASSWORD", "p");
	vi.stubEnv("DEMAND_MONTHLY_BUDGET_USD", "5");
});

async function clearSharedCaches() {
	await db.delete(keywordVolumes).where(eq(keywordVolumes.locationCode, BELGIUM));
	await db.delete(demandApiCache);
}

afterAll(async () => {
	vi.unstubAllEnvs();
	await clearSharedCaches();
	await deleteBrand(brandId);
});

describe("AI demand", () => {
	it("keeps the AI Overview's sources and People also ask from the rank check, without another call", async () => {
		await ranks.checkRanks(brandId, { fetcher });
		expect(calls.filter((path) => path === PATHS.organic)).toHaveLength(1);
		const [row] = await db.select().from(demandSerpFeatures).where(eq(demandSerpFeatures.brandId, brandId));
		expect(row).toMatchObject({ aiOverview: true, overviewCited: true });
		expect(row?.overviewReferences.map((reference) => reference.domain)).toEqual(["rival.example", "acme.example"]);
		expect(row?.peopleAlsoAsk).toEqual(["Quels documents pour ouvrir un compte en banque en ligne ?"]);
	});

	it("maps topics with an estimate, a trend and the share of voice, and does it again without duplicating", async () => {
		const first = await demand.refreshTopics(brandId, { fetcher, now: NOW });
		expect(first.topics).toBeGreaterThan(0);
		expect(first.costUsd).toBeGreaterThan(0);
		const topics = await db.select().from(demandTopics).where(eq(demandTopics.brandId, brandId));
		const bank = topics.find((topic) => topic.trackedPrompts.some((prompt) => prompt.value.includes("banque")));
		expect(bank?.estimate?.confidence).toBe("high");
		expect(bank?.estimate && bank.estimate.low <= bank.estimate.mid && bank.estimate.mid <= bank.estimate.high).toBe(
			true,
		);
		expect(bank?.trendDirection).toBe("growing");
		expect(bank?.shareOfVoice).toBeCloseTo(0.25);
		expect(bank?.leader).toBe("Rival");

		calls.length = 0;
		const second = await demand.refreshTopics(brandId, { fetcher, now: NOW });
		const again = await db.select().from(demandTopics).where(eq(demandTopics.brandId, brandId));
		expect(again.map((topic) => topic.key).sort()).toEqual(topics.map((topic) => topic.key).sort());
		expect(calls.filter((path) => path === PATHS.ai || path === PATHS.google)).toHaveLength(0);
		expect(second.costUsd).toBe(0);
	});

	it("checks AI Mode within the budget and caches the answer", async () => {
		const round = await demand.refreshAiMode(brandId, { fetcher, now: NOW });
		expect(round.checked).toBe(1);
		const [row] = await db.select().from(demandSerpFeatures).where(eq(demandSerpFeatures.brandId, brandId));
		expect(row?.aiMode?.cited).toBe(true);
		const [budget] = await db
			.select()
			.from(demandBudget)
			.where(and(eq(demandBudget.brandId, brandId), eq(demandBudget.month, "2026-12")));
		expect(budget?.reservedUsd).toBeGreaterThan(0);
		expect(budget?.reservedUsd).toBeLessThanOrEqual(5);
	});

	it("proposes prompts from real questions and competitors, scored, and keeps decisions across rounds", async () => {
		const expand = async () => ["Quels frais pour une banque en ligne au Sénégal ?"];
		const spentBefore = (await demand.budgetStatus(brandId, NOW)).spentUsd;
		const result = await demand.discoverPrompts(brandId, { fetcher, now: NOW, expand });
		expect(result.prompts).toBeGreaterThan(0);
		expect(calls).toContain(PATHS.mentions);
		expect(calls).toContain(PATHS.autocomplete);
		expect(result.costUsd).toBeCloseTo((await demand.budgetStatus(brandId, NOW)).spentUsd - spentBefore, 6);
		const rows = await db.select().from(demandPrompts).where(eq(demandPrompts.brandId, brandId));
		const origins = new Set(rows.flatMap((row) => row.origins));
		expect(origins).toContain("people-also-ask");
		expect(origins).toContain("llm-mentions");
		expect(origins).toContain("competitor");
		const gap = rows.find((row) => row.origins.includes("llm-mentions"));
		expect(gap?.competitors).toContain("Rival");
		expect(gap?.estimate?.mid).toBeGreaterThan(0);
		expect(gap?.prompt).toBe("Quelle banque en ligne ouvre un compte sans frais ?");
		for (const row of rows) {
			expect(row.score).toBeGreaterThan(0);
			expect(row.score).toBeLessThanOrEqual(100);
		}
		expect(rows.some((row) => row.prompt === "Quelle est la meilleure banque en ligne au Sénégal ?")).toBe(false);

		const dismissed = rows[0] as (typeof rows)[number];
		await demand.dismissDemandPrompts(brandId, [dismissed.id]);
		await demand.discoverPrompts(brandId, { fetcher, now: NOW, expand });
		const after = await db.select().from(demandPrompts).where(eq(demandPrompts.brandId, brandId));
		expect(after.find((row) => row.id === dismissed.id)?.status).toBe("dismissed");
		expect(after.filter((row) => row.key === dismissed.key)).toHaveLength(1);
		expect(after.length).toBe(rows.length);
	});

	it("adds a proposed prompt to the tracked ones once", async () => {
		const [row] = await db
			.select()
			.from(demandPrompts)
			.where(and(eq(demandPrompts.brandId, brandId), eq(demandPrompts.status, "new")))
			.limit(1);
		const { promptId } = await demand.addDemandPrompt(brandId, row?.id as string);
		promptIds.push(promptId);
		const [tracked] = await db.select().from(prompts).where(eq(prompts.id, promptId));
		expect(tracked?.value).toBe(row?.prompt);
		await expect(demand.addDemandPrompt(brandId, row?.id as string)).rejects.toThrow("not-found");
	});

	it("serves the public shape", async () => {
		const view = await brandDemand(brandId);
		expect(() => brandDemandSchema.parse(view)).not.toThrow();
		expect(view.mode).toBe("full");
		expect(view.serp).toMatchObject({ withOverview: 1, cited: 1 });
		expect(view.topics.length).toBeGreaterThan(0);
	});

	it("stops paying once the month's budget is spent and says so", async () => {
		vi.stubEnv("DEMAND_MONTHLY_BUDGET_USD", "0");
		await db.update(demandBudget).set({ reservedUsd: 0 }).where(eq(demandBudget.brandId, brandId));
		await addPrompt("Quel crédit immobilier choisir à Abidjan ?");
		const result = await demand.refreshTopics(brandId, { fetcher, now: new Date("2027-02-15T00:00:00Z") });
		expect(result.notes).toContain("budget");
		expect(calls).toHaveLength(0);
		const topics = await db.select().from(demandTopics).where(eq(demandTopics.brandId, brandId));
		expect(topics.some((topic) => topic.estimate !== null)).toBe(true);
	});

	it("degrades without DataForSEO: no call, labelled, impressions still used", async () => {
		vi.stubEnv("DATAFORSEO_LOGIN", "");
		vi.stubEnv("DATAFORSEO_PASSWORD", "");
		const result = await demand.refreshTopics(brandId, { fetcher, now: NOW });
		expect(result.notes).toContain("not-configured");
		expect(calls).toHaveLength(0);
		const view = await brandDemand(brandId);
		expect(view.mode).not.toBe("full");
		expect(view.notes).toContain("not-configured");
	});
});

describe("demand budget", () => {
	const at = (month: number) => new Date(Date.UTC(2031, month, 10));
	const spent = async (now: Date) => {
		const [row] = await db
			.select()
			.from(demandBudget)
			.where(and(eq(demandBudget.brandId, brandId), eq(demandBudget.month, demand.budgetMonth(now))));
		return row?.reservedUsd ?? 0;
	};

	it("does not lose a refund made while another call is being booked", async () => {
		const now = at(0);
		await demand.reserveBudget(brandId, 1, now, 10);
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const blocker = db.transaction(async (tx) => {
			await tx
				.select()
				.from(demandBudget)
				.where(and(eq(demandBudget.brandId, brandId), eq(demandBudget.month, demand.budgetMonth(now))))
				.for("update");
			await held;
		});
		await new Promise((resolve) => setTimeout(resolve, 100));
		const refund = demand.settleBudget(brandId, 1, 0, now);
		await new Promise((resolve) => setTimeout(resolve, 150));
		const booking = demand.reserveBudget(brandId, 0.5, now, 10);
		await new Promise((resolve) => setTimeout(resolve, 150));
		release();
		await Promise.all([blocker, refund, booking]);
		expect(await spent(now)).toBeCloseTo(0.5, 9);
	});

	it("keeps a paid answer when caching it fails, and does not give the money back", async () => {
		const now = at(1);
		const outcome = await demand.paidCall({
			brandId,
			key: `test-uncacheable-${Date.now()}`,
			costUsd: 0.25,
			now,
			limit: 10,
			// Postgres refuses a NUL character in jsonb: the cache write fails after the call succeeded.
			call: async () => ({ text: "a\u0000b" }),
		});
		expect(outcome).toMatchObject({ ok: true, value: { text: "a\u0000b" }, costUsd: 0.25 });
		expect(await spent(now)).toBeCloseTo(0.25, 9);
	});

	it("gives the money back only when DataForSEO refused the call", async () => {
		const now = at(2);
		const call = (error: unknown) =>
			demand.paidCall({
				brandId,
				key: `test-failing-${Math.random()}`,
				costUsd: 0.1,
				now,
				limit: 10,
				call: async () => {
					throw error;
				},
			});
		await call(new DataForSeoError(40501, "Invalid Field: 'keyword'."));
		expect(await spent(now)).toBeCloseTo(0, 9);
		await call(new TypeError("fetch failed"));
		await call(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
		expect(await spent(now)).toBeCloseTo(0.2, 9);
	});
});
