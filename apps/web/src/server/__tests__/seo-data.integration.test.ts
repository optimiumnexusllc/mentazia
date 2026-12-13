import { db } from "@workspace/lib/db/db";
import { brandKeywords, brandPageIndex, brandSearchSettings, competitors } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SITE = "https://acme.example";
const sitemap = Array.from({ length: 6 }, (_, i) => ({
	url: `${SITE}/p${i}`,
	lastmod: new Date(Date.UTC(2026, 10, 20 + i)),
}));

vi.mock("../../../../../packages/lib/src/search-engines/sync", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@workspace/lib/search-engines/sync")>();
	return {
		...actual,
		siteSitemap: vi.fn(async () => sitemap),
		googleServiceAccount: () => ({ clientEmail: "m@p.iam.gserviceaccount.com", privateKey: "k" }),
	};
});

vi.mock("../../../../../packages/lib/src/search-engines/google", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@workspace/lib/search-engines")>();
	return {
		...actual,
		// p0 and p1 drew impressions (www and trailing slash must not matter).
		pagesWithImpressions: vi.fn(async () => [
			{ url: "https://www.acme.example/p0/", clicks: 3, impressions: 120 },
			{ url: `${SITE}/p1`, clicks: 0, impressions: 4 },
		]),
		inspectPage: vi.fn(async (_a: unknown, _p: string, url: string) => ({
			url,
			verdict: url.endsWith("p5") ? "FAIL" : "PASS",
			coverageState: url.endsWith("p5") ? "Crawled - currently not indexed" : "Submitted and indexed",
			pageFetchState: "SUCCESSFUL",
			indexingState: "INDEXING_ALLOWED",
			robotsTxtState: "ALLOWED",
			lastCrawlTime: "2026-12-01T10:00:00Z",
			googleCanonical: null,
			userCanonical: null,
		})),
	};
});

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const coverage = await import("@workspace/lib/search-engines/coverage-sync");
const ranks = await import("@workspace/lib/search-engines/ranks-sync");
const google = await import("../../../../../packages/lib/src/search-engines/google");
const ownership = await import("@workspace/lib/search-engines/site-ownership");

let brandId: string;

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme", website: SITE });
	await db.insert(brandSearchSettings).values({ brandId, googleProperty: "sc-domain:acme.example" });
	const { token } = await ownership.siteVerification(brandId);
	await ownership.verifySite(brandId, {
		resolveTxt: async () => [[`mentazia-site-verification=${token}`]],
		fetchPage: async () => null,
	});
	await db.insert(competitors).values({ brandId, name: "Rival", domains: ["rival.example"] });
});

afterAll(async () => {
	vi.unstubAllEnvs();
	await deleteBrand(brandId);
});

describe("index coverage", () => {
	it("covers the sitemap: traffic first, then inspections within the budget", async () => {
		const result = await coverage.syncCoverage(brandId, { now: new Date("2026-12-03T02:00:00Z"), inspections: 3 });
		expect(result.sitemapPages).toBe(6);
		expect(result.inspected).toBe(3);
		// Newest unchecked pages are inspected first.
		expect(vi.mocked(google.inspectPage).mock.calls.map((call) => call[2])).toEqual([
			`${SITE}/p5`,
			`${SITE}/p4`,
			`${SITE}/p3`,
		]);
		expect(result.counts).toMatchObject({ total: 6, indexed: 4, indexedByTraffic: 2, notIndexed: 1, unchecked: 1 });

		const problems = await coverage.coveragePages(brandId, "problems");
		expect(problems.rows.map((row) => row.url)).toEqual([`${SITE}/p5`]);
		expect(await coverage.unindexedPages(brandId)).toEqual([`${SITE}/p5`]);
		const csv = await coverage.coverageCsv(brandId);
		expect(csv.split("\n")).toHaveLength(7);
		expect(csv).toContain(`${SITE}/p0,`);
	});

	it("finishes the remaining page the next night and drops pages gone from the sitemap", async () => {
		vi.mocked(google.inspectPage).mockClear();
		sitemap.pop();
		const result = await coverage.syncCoverage(brandId, { now: new Date("2026-12-04T02:00:00Z"), inspections: 3 });
		expect(vi.mocked(google.inspectPage).mock.calls.map((call) => call[2])).toEqual([`${SITE}/p2`]);
		expect(result.counts).toMatchObject({ total: 5, unchecked: 0 });
		const rows = await db.select().from(brandPageIndex).where(eq(brandPageIndex.brandId, brandId));
		expect(rows.some((row) => row.url.endsWith("p5"))).toBe(false);
	});
});

describe("keyword positions", () => {
	it("checks keywords on both engines and keeps the trend", async () => {
		vi.stubEnv("DATAFORSEO_LOGIN", "l");
		vi.stubEnv("DATAFORSEO_PASSWORD", "p");
		await db.insert(brandKeywords).values({ brandId, keyword: "crm pme" });
		let position = 8;
		const fetcher = (async (url: string) => {
			const items = [
				{ type: "organic", rank_group: 1, domain: "rival.example", url: "https://rival.example/" },
				{ type: "organic", rank_group: position, domain: "acme.example", url: `${SITE}/crm` },
			];
			if (url.includes("/google/")) {
				items.unshift({
					type: "ai_overview",
					rank_group: 1,
					references: [{ type: "ai_overview_reference", url: "https://rival.example/x" }],
				} as never);
			}
			return new Response(JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ items }] }] }));
		}) as typeof fetch;
		expect(await ranks.checkRanks(brandId, { fetcher })).toMatchObject({ ok: true, checked: 2, failed: 0 });
		position = 5;
		await ranks.checkRanks(brandId, { fetcher });
		const [row] = await ranks.keywordTable(brandId);
		expect(row?.google).toMatchObject({ position: 5, change: 3, url: `${SITE}/crm` });
		expect(row?.google?.aiOverview).toMatchObject({ cited: false, competitors: ["Rival"] });
		expect(row?.google?.competitors).toEqual([{ name: "Rival", position: 1 }]);
		expect(row?.bing).toMatchObject({ position: 5, aiOverview: null });
		expect(row?.google?.history.map((point) => point.position)).toEqual([8, 5]);
	});

	it("checks positions from any country, in a language DataForSEO knows", async () => {
		await db
			.update(brandSearchSettings)
			.set({ rankCountry: "BR", rankLanguage: "pt" })
			.where(eq(brandSearchSettings.brandId, brandId));
		const sent: Record<string, unknown>[] = [];
		const fetcher = (async (_url: string, init?: RequestInit) => {
			sent.push(...(JSON.parse(String(init?.body)) as Record<string, unknown>[]));
			return new Response(
				JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ items: [] }] }] }),
			);
		}) as typeof fetch;
		await ranks.checkRanks(brandId, { fetcher });
		expect(sent[0]).toMatchObject({ location_code: 2076, language_code: "pt-BR" });
		await db
			.update(brandSearchSettings)
			.set({ rankCountry: null, rankLanguage: null })
			.where(eq(brandSearchSettings.brandId, brandId));
	});

	it("records why an engine failed", async () => {
		const failing = (async () =>
			new Response(
				JSON.stringify({ status_code: 20000, tasks: [{ status_code: 40210, status_message: "Payment" }] }),
			)) as unknown as typeof fetch;
		expect(await ranks.checkRanks(brandId, { fetcher: failing })).toMatchObject({ ok: false, code: "balance" });
		const [settings] = await db.select().from(brandSearchSettings).where(eq(brandSearchSettings.brandId, brandId));
		expect(settings?.ranksError).toBe("balance");
	});

	it("skips a keyword DataForSEO rejects and checks the others", async () => {
		const other = await createBrand({ name: "Beta", website: "https://beta.example" });
		try {
			await db.insert(brandKeywords).values({ brandId: other, keyword: "mot clé refusé" });
			for (let index = 0; index < 6; index++) {
				await db.insert(brandKeywords).values({ brandId: other, keyword: `logiciel ${index}` });
			}
			const fetcher = (async (_url: string, init?: RequestInit) => {
				const [task] = JSON.parse(String(init?.body)) as { keyword: string }[];
				if (task?.keyword === "mot clé refusé") {
					return new Response(
						JSON.stringify({
							status_code: 20000,
							tasks: [{ status_code: 40501, status_message: "Invalid Field: 'keyword'." }],
						}),
					);
				}
				await new Promise((resolve) => setTimeout(resolve, 30));
				return new Response(
					JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ items: [] }] }] }),
				);
			}) as typeof fetch;
			expect(await ranks.checkRanks(other, { fetcher })).toMatchObject({
				ok: true,
				checked: 12,
				failed: 2,
				engines: { google: "invalid", bing: "invalid" },
			});
		} finally {
			await deleteBrand(other);
		}
	});
});
