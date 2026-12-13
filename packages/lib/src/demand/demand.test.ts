import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { BrandMarket } from "../content/market";
import { marketFor } from "../markets";
import { clearGoogleTokenCache, QUESTION_QUERY_REGEX, questionQueries } from "../search-engines/google";
import { classify, promptTypeOf } from "./classify";
import { clusterTexts, topicFor } from "./cluster";
import {
	AI_MODE_PATH,
	AUTOCOMPLETE_PATH,
	fetchAiMode,
	fetchAutocomplete,
	fetchMentionQuestions,
	LLM_MENTIONS_PATH,
	overviewSources,
	readSerpFeatures,
} from "./dfs";
import { type Candidate, candidateKey, competitorPrompts, mergeCandidates, templatePrompts, tidy } from "./discovery";
import {
	calibrateRatio,
	DEFAULT_RATIO,
	estimateDemand,
	type Ratio,
	readTrend,
	roundEstimate,
	shareOf,
	sumTrends,
	type TopicReadings,
} from "./estimate";
import { priorityFactors, priorityScore } from "./priority";
import { type Member, mergeMembers, promptTypeShares, topicFromCluster } from "./topics";
import { volumeCostCeiling } from "./volumes";

const DEFAULT: Ratio = calibrateRatio([]);
const place: BrandMarket = {
	market: marketFor("SN") ?? (marketFor("FR") as NonNullable<ReturnType<typeof marketFor>>),
	language: "fr",
};

function months(values: (number | null)[], startYear = 2025, startMonth = 12) {
	return values.map((volume, index) => {
		const offset = startMonth - 1 + index;
		return { year: startYear + Math.floor(offset / 12), month: (offset % 12) + 1, volume };
	});
}

describe("demand estimate", () => {
	it("gives an ordered interval with a confidence and the sources used", () => {
		const estimate = estimateDemand(
			{ ai: [{ keyword: "banque en ligne", volume: 900 }], google: [{ keyword: "banque en ligne", volume: 8000 }] },
			DEFAULT,
		);
		expect(estimate).not.toBeNull();
		if (!estimate) return;
		expect(estimate.low).toBeLessThanOrEqual(estimate.mid);
		expect(estimate.mid).toBeLessThanOrEqual(estimate.high);
		expect(estimate.low).toBeLessThan(estimate.high);
		expect(estimate.evidence.map((entry) => entry.kind)).toEqual(["ai-volume", "google-volume"]);
		expect(["high", "medium"]).toContain(estimate.confidence);
		expect(estimate.ratio).toEqual({ value: DEFAULT_RATIO, calibrated: false, pairs: 0 });
	});

	it("returns nothing for a market without any reading, rather than a made-up zero", () => {
		expect(
			estimateDemand({ ai: [{ keyword: "x", volume: null }], google: [{ keyword: "x", volume: null }] }, DEFAULT),
		).toBeNull();
		expect(estimateDemand({ ai: [], google: [] }, DEFAULT)).toBeNull();
	});

	it("grows with every source's volume (monotone) and never yields NaN", () => {
		const base = (ai: number, google: number): TopicReadings => ({
			ai: [{ keyword: "k", volume: ai }],
			google: [{ keyword: "k", volume: google }],
		});
		const values = [0, 1, 10, 100, 1000, 100_000];
		for (const google of values) {
			let previous = -1;
			for (const ai of values) {
				const estimate = estimateDemand(base(ai, google), DEFAULT);
				expect(estimate).not.toBeNull();
				const { low, mid, high } = estimate as NonNullable<typeof estimate>;
				for (const value of [low, mid, high]) expect(Number.isFinite(value)).toBe(true);
				expect(low <= mid && mid <= high).toBe(true);
				expect(mid).toBeGreaterThanOrEqual(previous);
				previous = mid;
			}
		}
		const odd = estimateDemand(
			{ ai: [{ keyword: "k", volume: Number.NaN }], google: [{ keyword: "k", volume: Number.POSITIVE_INFINITY }] },
			DEFAULT,
		);
		expect(odd).toBeNull();
	});

	it("is tighter and more confident with a direct AI volume than with search impressions alone", () => {
		const direct = estimateDemand(
			{ ai: [{ keyword: "k", volume: 500 }], google: [{ keyword: "k", volume: 5000 }] },
			DEFAULT,
		);
		const indirect = estimateDemand({ ai: [], google: [], searchConsole: [{ keyword: "k", volume: 5000 }] }, DEFAULT);
		expect(direct && indirect).toBeTruthy();
		const width = (e: NonNullable<typeof direct>) => Math.log1p(e.high) - Math.log1p(e.low);
		expect(width(direct as NonNullable<typeof direct>)).toBeLessThan(width(indirect as NonNullable<typeof indirect>));
		expect(indirect?.confidence).toBe("low");
		expect(indirect?.evidence.map((entry) => entry.kind)).toEqual(["search-console"]);
	});

	it("counts the AI-to-search ratio's uncertainty once, however many search sources share it", () => {
		const searchesOnly = estimateDemand(
			{
				ai: [],
				google: [{ keyword: "k", volume: 1000 }],
				searchConsole: [{ keyword: "k", volume: 3000 }],
				bing: [{ keyword: "k", volume: 1000 }],
			},
			DEFAULT,
		);
		expect(searchesOnly?.evidence.map((entry) => entry.kind)).toEqual(["google-volume", "search-console", "bing"]);
		expect(searchesOnly?.confidence).toBe("low");
		const width = Math.log1p(searchesOnly?.high ?? 0) - Math.log1p(searchesOnly?.low ?? 0);
		// The default ratio alone is uncertain by a factor of e: no number of search readings can narrow that.
		expect(width).toBeGreaterThan(2 * 1.2816 * DEFAULT.spread * 0.95);
	});

	it("only counts impressions when they exceed the search volume they would duplicate", () => {
		const covered = estimateDemand(
			{ ai: [], google: [{ keyword: "k", volume: 10_000 }], searchConsole: [{ keyword: "k", volume: 2000 }] },
			DEFAULT,
		);
		expect(covered?.evidence.map((entry) => entry.kind)).toEqual(["google-volume"]);
	});

	it("calibrates the AI-to-search ratio on the market's own keywords, robustly", () => {
		const ratio = calibrateRatio([
			{ ai: 100, google: 1000 },
			{ ai: 200, google: 1000 },
			{ ai: 150, google: 1000 },
			{ ai: 5000, google: 10 },
			{ ai: null, google: 1000 },
			{ ai: 0, google: 1000 },
		]);
		expect(ratio.calibrated).toBe(true);
		expect(ratio.pairs).toBe(4);
		expect(ratio.value).toBeGreaterThan(0.1);
		expect(ratio.value).toBeLessThan(1);
		expect(calibrateRatio([{ ai: 1, google: 10 }]).calibrated).toBe(false);
	});

	it("rounds to two significant digits without breaking the order", () => {
		expect(roundEstimate(1234)).toBe(1200);
		expect(roundEstimate(7.4)).toBe(7);
		expect(roundEstimate(-3)).toBe(0);
		expect(roundEstimate(Number.NaN)).toBe(0);
		expect(shareOf({ low: 100, mid: 200, high: 400 } as never, 0.5)).toEqual({ low: 50, mid: 100, high: 200 });
		expect(shareOf({ low: 100, mid: 200, high: 400 } as never, Number.NaN)).toEqual({ low: 0, mid: 0, high: 0 });
	});
});

describe("demand trend", () => {
	it("tells growth, decline and stability apart, and needs six months", () => {
		expect(readTrend(months([100, 100, 100, 150, 150, 150])).direction).toBe("growing");
		expect(readTrend(months([200, 200, 200, 100, 100, 100])).direction).toBe("declining");
		expect(readTrend(months([100, 105, 100, 102, 100, 104])).direction).toBe("stable");
		expect(readTrend(months([100, 120])).direction).toBeNull();
		expect(readTrend(months([0, 0, 0, 10, 10, 10]))).toMatchObject({ direction: "growing", change: null });
	});

	it("finds peak months only over a full, varying year", () => {
		const year = months([100, 100, 100, 100, 100, 300, 300, 100, 100, 100, 100, 100], 2025, 1);
		expect(readTrend(year).peakMonths).toEqual([6, 7]);
		expect(readTrend(months([100, 101, 99, 100, 100, 100, 101, 99, 100, 100, 100, 100])).peakMonths).toEqual([]);
	});

	it("adds keywords' trends month by month", () => {
		const summed = sumTrends([months([1, 2, null]), months([10, null, 30])]);
		expect(summed.map((month) => month.volume)).toEqual([11, 2, 30]);
	});
});

describe("prompt classification", () => {
	it("files questions by type, journey stage and intent, in French and English", () => {
		expect(classify("Quelle est la meilleure banque en ligne au Sénégal ?")).toMatchObject({
			type: "recommendation",
			stage: "comparison",
			intent: "commercial",
		});
		expect(classify("Wave ou Orange Money pour envoyer de l'argent ?").type).toBe("comparison");
		expect(classify("Où acheter un panneau solaire à Dakar ?")).toMatchObject({
			stage: "decision",
			intent: "transactional",
		});
		expect(classify("Combien coûte un abonnement fibre ?").type).toBe("price");
		expect(classify("Comment résilier mon abonnement ?")).toMatchObject({ stage: "post-purchase", intent: "support" });
		expect(classify("Qu'est-ce que le mobile money ?")).toMatchObject({ type: "definition", stage: "discovery" });
		expect(classify("How much does a CRM cost?").type).toBe("price");
		expect(classify("is acme legit").type).toBe("review");
		expect(promptTypeOf("chercher un emploi")).toBe("other");
	});

	it("reads the brand's own name as navigation or after-purchase help", () => {
		expect(classify("acme bank", ["Acme Bank"]).intent).toBe("navigational");
		expect(classify("Comment utiliser Acme ?", ["Acme"])).toMatchObject({ stage: "post-purchase", intent: "support" });
	});
});

describe("topic clustering", () => {
	const items = [
		{ text: "banque en ligne sénégal", weight: 900 },
		{ text: "meilleure banque en ligne au Sénégal", weight: 300 },
		{ text: "ouvrir un compte bancaire en ligne", weight: 200 },
		{ text: "transfert d'argent mobile money", weight: 800 },
		{ text: "frais transfert d'argent mobile", weight: 100 },
		{ text: "Acme", weight: 5000 },
	];

	it("groups wordings of the same need, heaviest first, and leaves the brand's name out", () => {
		const clusters = clusterTexts(items, ["Acme"]);
		expect(clusters.length).toBeGreaterThanOrEqual(2);
		const bank = clusters.find((cluster) => cluster.items.some((item) => item.text === "banque en ligne sénégal"));
		expect(bank?.items.map((item) => item.text)).toContain("meilleure banque en ligne au Sénégal");
		const money = clusters.find((cluster) => cluster.items.some((item) => item.text.startsWith("transfert")));
		expect(money?.items.map((item) => item.text)).toContain("frais transfert d'argent mobile");
		expect(bank?.key).not.toBe(money?.key);
		expect(clusters.flatMap((cluster) => cluster.items).some((item) => item.text === "Acme")).toBe(false);
		expect(clusters[0]?.weight).toBeGreaterThanOrEqual(clusters[1]?.weight ?? 0);
	});

	it("is deterministic and keeps unique keys", () => {
		const first = clusterTexts(items, ["Acme"]);
		const again = clusterTexts([...items].reverse(), ["Acme"]);
		expect(again.map((cluster) => cluster.key)).toEqual(first.map((cluster) => cluster.key));
		expect(new Set(first.map((cluster) => cluster.key)).size).toBe(first.length);
	});

	it("finds the topic of a new question, or none", () => {
		const clusters = clusterTexts(items, ["Acme"]);
		expect(topicFor("Quelle banque en ligne choisir au Sénégal ?", clusters)?.items[0]?.text).toBe(
			"banque en ligne sénégal",
		);
		expect(topicFor("recette du thiéboudienne", clusters)).toBeNull();
	});
});

describe("topic building", () => {
	const members: Member[] = [
		{ text: "banque en ligne sénégal", keyword: "banque en ligne sénégal", origin: "search-console", monthly: 300 },
		{ text: "Combien coûte une banque en ligne ?", keyword: "banque ligne", origin: "people-also-ask", monthly: 0 },
		{ text: "Quelle banque en ligne choisir ?", keyword: "banque ligne", origin: "prompt", monthly: 0, promptId: "p1" },
	];
	const cluster = {
		key: "banque-ligne",
		label: "banque en ligne sénégal",
		items: [],
		weight: 0,
		core: ["banque", "ligne"],
	};

	it("sizes, splits by prompt type and reads share of voice", () => {
		const volumes = new Map([
			[
				"banque en ligne sénégal",
				{
					keyword: "banque en ligne sénégal",
					aiVolume: 400,
					aiTrend: months([300, 300, 300, 500, 500, 500]),
					googleVolume: 2000,
					googleTrend: [],
				},
			],
			["banque ligne", { keyword: "banque ligne", aiVolume: 100, aiTrend: [], googleVolume: 900, googleTrend: [] }],
		]);
		const topic = topicFromCluster({
			cluster,
			members,
			volumes,
			ratio: DEFAULT,
			visibility: {
				runs: 10,
				brandRuns: 2,
				competitors: new Map([
					["Rival", 6],
					["Other", 1],
				]),
			},
		});
		expect(topic.estimate?.mid).toBeGreaterThan(0);
		expect(topic.keywords[0]).toBe("banque en ligne sénégal");
		expect(topic.trendDirection).toBe("growing");
		expect(topic.brandShare).toBeCloseTo(0.2);
		expect(topic.shareOfVoice).toBeCloseTo(2 / 9);
		expect(topic.leader).toBe("Rival");
		expect(topic.trackedPrompts).toEqual([{ promptId: "p1", value: "Quelle banque en ligne choisir ?" }]);
		const shares = topic.promptTypes.reduce((sum, entry) => sum + entry.share, 0);
		expect(shares).toBeGreaterThan(0.98);
		expect(shares).toBeLessThan(1.02);
		for (const type of topic.promptTypes) expect(type.mid).toBeLessThanOrEqual(topic.estimate?.mid ?? 0);
	});

	it("shows no estimate and no share of voice when nothing is known", () => {
		const topic = topicFromCluster({ cluster, members: members.slice(1), volumes: new Map(), ratio: DEFAULT });
		expect(topic.estimate).toBeNull();
		expect(topic.shareOfVoice).toBeNull();
		expect(topic.trendDirection).toBeNull();
		expect(promptTypeShares(members, new Map()).length).toBeGreaterThan(0);
	});

	it("merges a text seen from several sources and keeps the tracked prompt's id", () => {
		const merged = mergeMembers([
			{ text: "Banque en ligne ?", keyword: "x", origin: "prompt", monthly: 0, promptId: "p1" },
			{ text: "banque en ligne", keyword: "x", origin: "search-console", monthly: 50 },
		]);
		expect(merged).toHaveLength(1);
		expect(merged[0]).toMatchObject({ origin: "search-console", monthly: 50, promptId: "p1" });
	});
});

describe("priority score", () => {
	const base: Parameters<typeof priorityFactors>[0] = {
		volume: 1000,
		referenceVolume: 1000,
		intent: "commercial",
		brandShare: 0.1,
		competitors: 1,
		present: false,
		contentWords: 4,
	};

	it("rises with volume, commercial intent, a wider gap and ease", () => {
		const score = (input: Partial<typeof base>) => priorityScore(priorityFactors({ ...base, ...input }));
		expect(score({ volume: 1000 })).toBeGreaterThan(score({ volume: 10 }));
		expect(score({})).toBeGreaterThan(score({ intent: "informational" }));
		expect(score({ brandShare: 0 })).toBeGreaterThan(score({ brandShare: 0.9 }));
		expect(score({ present: true })).toBeGreaterThan(score({ present: false }));
		expect(score({})).toBeLessThanOrEqual(100);
	});

	it("keeps unknown values in range rather than zero or NaN", () => {
		const factors = priorityFactors({ ...base, volume: null, brandShare: null, referenceVolume: Number.NaN });
		for (const value of Object.values(factors)) {
			expect(value).toBeGreaterThanOrEqual(0.1);
			expect(value).toBeLessThanOrEqual(1);
		}
		expect(Number.isFinite(priorityScore(factors))).toBe(true);
	});
});

describe("discovery candidates", () => {
	it("pools the same question found from several sources", () => {
		const candidates: Candidate[] = [
			{ query: "meilleure banque en ligne sénégal", origin: "search-console", monthly: 120 },
			{
				query: "Meilleures banques en ligne Sénégal ?",
				prompt: "Meilleures banques en ligne Sénégal ?",
				origin: "people-also-ask",
				monthly: 0,
			},
			{ query: "banque mobile", origin: "llm-mentions", monthly: 0, aiVolume: 40, competitors: ["Rival"] },
			{ query: "banque mobile", origin: "autocomplete", monthly: 0, aiVolume: null },
		];
		const merged = mergeCandidates(candidates);
		expect(merged).toHaveLength(2);
		const bank = merged.find((entry) => entry.key === candidateKey("meilleure banque en ligne sénégal"));
		expect(bank?.origins.sort()).toEqual(["people-also-ask", "search-console"]);
		expect(bank?.monthly).toBe(120);
		expect(bank?.prompt).toBe("Meilleures banques en ligne Sénégal ?");
		const mobile = merged.find((entry) => entry.query === "banque mobile");
		expect(mobile).toMatchObject({ aiVolume: 40, competitors: ["Rival"] });
	});

	it("writes fixed wordings for French and English only", () => {
		expect(templatePrompts("banque en ligne", place)).toHaveLength(3);
		expect(templatePrompts("x", { ...place, language: "wo" })).toEqual([]);
		expect(competitorPrompts("Acme", ["Rival"], "fr")).toEqual([
			"Quelles sont les meilleures alternatives à Rival ?",
			"Rival ou Acme : lequel choisir ?",
		]);
		expect(competitorPrompts("Acme", ["Rival"], "de")).toEqual([]);
	});

	it("bounds the volume spend of a refresh", () => {
		expect(volumeCostCeiling(0)).toBe(0);
		expect(volumeCostCeiling(10)).toBeCloseTo(0.01 + 0.09 + 0.001);
		expect(volumeCostCeiling(1500)).toBeCloseTo(2 * (0.01 + 0.09) + 0.15);
	});
});

describe("DataForSEO demand endpoints", () => {
	afterEach(() => {
		delete process.env.DATAFORSEO_LOGIN;
		delete process.env.DATAFORSEO_PASSWORD;
	});

	function fakeFetch(result: unknown, seen: { path?: string; body?: unknown }[] = []): typeof fetch {
		return (async (url: string, init: RequestInit) => {
			seen.push({ path: url.replace("https://api.dataforseo.com/v3", ""), body: JSON.parse(String(init.body)) });
			return new Response(JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: [result] }] }), {
				status: 200,
			});
		}) as unknown as typeof fetch;
	}

	it("reads LLM Mentions questions with their AI volume and source domains", async () => {
		process.env.DATAFORSEO_LOGIN = "l";
		process.env.DATAFORSEO_PASSWORD = "p";
		const seen: { path?: string; body?: unknown }[] = [];
		const questions = await fetchMentionQuestions(
			{ domains: ["rival.com"], exclude: ["acme.com"], place },
			fakeFetch(
				{
					total_count: 2,
					items: [
						{
							platform: "google",
							model_name: "google_ai_overview",
							question: "quelle est la meilleure banque en ligne",
							answer: "…",
							ai_search_volume: 390,
							monthly_searches: [{ year: 2026, month: 11, search_volume: 390 }],
							sources: [
								{ domain: "www.rival.com", url: "https://www.rival.com/banque", title: "Rival" },
								{ domain: "blog.example.org", url: "https://blog.example.org/x" },
							],
						},
						{ question: "", ai_search_volume: 10 },
						{ question: "frais banque", ai_search_volume: null, sources: null },
					],
				},
				seen,
			),
		);
		expect(seen[0]?.path).toBe(LLM_MENTIONS_PATH);
		const task = ((seen[0]?.body ?? []) as Record<string, unknown>[])[0] as Record<string, unknown>;
		expect(task.target).toEqual([
			{ domain: "rival.com", search_filter: "include", search_scope: "sources", include_subdomains: true },
			{ domain: "acme.com", search_filter: "exclude", search_scope: "sources", include_subdomains: true },
		]);
		expect(task).toMatchObject({
			platform: "google",
			location_code: place.market.location,
			order_by: ["ai_search_volume,desc"],
		});
		expect(questions).toEqual([
			{
				question: "quelle est la meilleure banque en ligne",
				aiVolume: 390,
				domains: ["rival.com", "blog.example.org"],
			},
			{ question: "frais banque", aiVolume: null, domains: [] },
		]);
	});

	it("reads Google suggestions", async () => {
		process.env.DATAFORSEO_LOGIN = "l";
		process.env.DATAFORSEO_PASSWORD = "p";
		const seen: { path?: string }[] = [];
		const suggestions = await fetchAutocomplete(
			"banque en ligne",
			place,
			fakeFetch(
				{
					items: [
						{ type: "autocomplete", rank_group: 1, suggestion: "banque en ligne sénégal" },
						{ type: "autocomplete", rank_group: 2, suggestion: "banque en ligne sénégal" },
						{ type: "other", suggestion: "x" },
					],
				},
				seen,
			),
		);
		expect(seen[0]?.path).toBe(AUTOCOMPLETE_PATH);
		expect(suggestions).toEqual(["banque en ligne sénégal"]);
	});

	it("reads AI Overview and AI Mode sources and People also ask from a results page", async () => {
		process.env.DATAFORSEO_LOGIN = "l";
		process.env.DATAFORSEO_PASSWORD = "p";
		const page = {
			items: [
				{
					type: "ai_overview",
					items: [
						{
							type: "ai_overview_element",
							references: [
								{
									type: "ai_overview_reference",
									source: "Acme",
									domain: "acme.com",
									url: "https://acme.com/a",
									title: "A",
								},
							],
						},
					],
					references: [
						{ type: "ai_overview_reference", domain: "rival.com", url: "https://rival.com/b", title: "B" },
						{ type: "ai_overview_reference", domain: "acme.com", url: "https://acme.com/a", title: "A" },
					],
				},
				{
					type: "people_also_ask",
					items: [
						{ type: "people_also_ask_element", title: "Quelle banque choisir ?", expanded_element: [] },
						{ type: "people_also_ask_element", title: "  " },
					],
				},
				{ type: "organic", url: "https://acme.com" },
			],
		};
		const features = readSerpFeatures(page, ["acme.com"]);
		expect(features).toEqual({
			aiOverview: true,
			cited: true,
			references: [
				{ url: "https://acme.com/a", domain: "acme.com", title: "A" },
				{ url: "https://rival.com/b", domain: "rival.com", title: "B" },
			],
			peopleAlsoAsk: ["Quelle banque choisir ?"],
		});
		expect(readSerpFeatures(null, ["acme.com"])).toEqual({
			aiOverview: false,
			cited: false,
			references: [],
			peopleAlsoAsk: [],
		});
		expect(overviewSources({ type: "ai_overview_reference" })).toEqual([]);
		const seen: { path?: string }[] = [];
		const mode = await fetchAiMode("banque", place, ["rival.com"], fakeFetch(page, seen));
		expect(seen[0]?.path).toBe(AI_MODE_PATH);
		expect(mode.cited).toBe(true);
	});

	it("surfaces DataForSEO's refusals as errors", async () => {
		process.env.DATAFORSEO_LOGIN = "l";
		process.env.DATAFORSEO_PASSWORD = "p";
		const refusing = (async () =>
			new Response(
				JSON.stringify({ status_code: 20000, tasks: [{ status_code: 40204, status_message: "Access denied" }] }),
				{
					status: 200,
				},
			)) as unknown as typeof fetch;
		await expect(fetchAutocomplete("x", place, refusing)).rejects.toMatchObject({ code: 40204 });
	});
});

describe("Search Console questions", () => {
	const pem = generateKeyPairSync("rsa", { modulusLength: 2048 })
		.privateKey.export({ type: "pkcs8", format: "pem" })
		.toString();
	const account = { clientEmail: "m@p.iam.gserviceaccount.com", privateKey: pem };
	afterEach(() => clearGoogleTokenCache());

	it("keeps question-like and long queries, and leaves bare keywords out", () => {
		const pattern = new RegExp(QUESTION_QUERY_REGEX);
		expect(pattern.test("comment ouvrir un compte")).toBe(true);
		expect(pattern.test("best crm vs hubspot")).toBe(true);
		expect(pattern.test("banque en ligne sans frais sénégal")).toBe(true);
		expect(pattern.test("acme login?")).toBe(true);
		expect(pattern.test("crm")).toBe(false);
		expect(pattern.test("banque en ligne")).toBe(false);
	});

	it("asks 90 days of question-like queries and reads them", async () => {
		const bodies: Record<string, unknown>[] = [];
		const fetcher = (async (url: string, init?: RequestInit) => {
			if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }));
			bodies.push(JSON.parse(String(init?.body)));
			return new Response(
				JSON.stringify({
					rows: [{ keys: ["comment ouvrir un compte"], clicks: 1, impressions: 90, ctr: 0.01, position: 7.26 }],
				}),
			);
		}) as unknown as typeof fetch;
		const rows = await questionQueries(account, "sc-domain:acme.com", new Date("2026-12-10T00:00:00Z"), fetcher);
		expect(rows).toEqual([{ key: "comment ouvrir un compte", clicks: 1, impressions: 90, ctr: 0.01, position: 7.3 }]);
		expect(bodies[0]).toMatchObject({
			startDate: "2026-09-09",
			endDate: "2026-12-07",
			dimensions: ["query"],
			dimensionFilterGroups: [
				{ filters: [{ dimension: "query", operator: "includingRegex", expression: QUESTION_QUERY_REGEX }] },
			],
		});
	});

	it("writes found questions as questions", () => {
		expect(tidy("quelle banque en ligne choisir", "fr")).toBe("Quelle banque en ligne choisir ?");
		expect(tidy("banque mobile", "fr")).toBe("Banque mobile");
		expect(tidy("  ", "fr")).toBe("");
	});
});
