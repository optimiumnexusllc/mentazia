import { db } from "@workspace/lib/db/db";
import { brands, promptRuns } from "@workspace/lib/db/schema";
import { resolveAiLocale } from "@workspace/lib/markets";
import { getProvider, runLocaleColumns } from "@workspace/lib/providers";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createBrand, createPrompt, deleteBrand } from "@/test/integration/stats-fixtures";
import { aiMarketView, saveAiMarket } from "../ai-market-core";
import { apiUpdateInputToInternal, buildBrandResult, updateBrand, updateBrandBodySchema } from "../onboarding-core";

let brandId: string;
let promptId: string;

/** One reading the way the worker takes it: the brand's market, read fresh, handed to the provider and recorded. */
async function readAnswer(model: string, provider: string) {
	const brand = await db.query.brands.findFirst({ where: eq(brands.id, brandId) });
	if (!brand) throw new Error("brand gone");
	const { country, language } = resolveAiLocale(brand);
	const locale = { country, language };
	const result = await getProvider(provider).run(model, "meilleure banque en ligne", { webSearch: true, locale });
	await db.insert(promptRuns).values({
		promptId,
		brandId,
		model,
		provider,
		version: "test",
		webSearchEnabled: true,
		rawOutput: result.rawOutput as object,
		webQueries: [],
		...runLocaleColumns(locale, result.localization),
	});
}

beforeAll(async () => {
	vi.stubEnv("SCRAPE_TARGETS", "chatgpt:stub:online");
	brandId = await createBrand({ name: "Banque Exemple", website: "https://banque-exemple.ci" });
	promptId = await createPrompt(brandId);
});

afterAll(async () => {
	vi.unstubAllEnvs();
	await deleteBrand(brandId);
});

describe("AI readings market", () => {
	it("shows a brand without a country domain the market its answers are read from, whatever the interface language", async () => {
		const comBrand = await createBrand({ name: "Exemple Com", website: "https://exemple-com.com" });
		try {
			const row = await db.query.brands.findFirst({ where: eq(brands.id, comBrand) });
			if (!row) throw new Error("brand gone");
			const read = resolveAiLocale(row);
			for (const locale of ["fr", "en"] as const) {
				const view = await aiMarketView(comBrand, locale);
				expect({ country: view?.country, language: view?.language }).toEqual({
					country: read.country,
					language: read.language,
				});
			}
			expect(read.country).toBe("FR");
		} finally {
			await deleteBrand(comBrand);
		}
	});

	it("deduces the market from the national domain until the brand chooses", async () => {
		const view = await aiMarketView(brandId, "fr");
		expect(view).toMatchObject({ country: "CI", language: "fr", deduced: true });
		expect(view?.markets.find((market) => market.code === "CI")?.name).toBe("Côte d’Ivoire");
		expect(view?.targets).toEqual([{ model: "chatgpt", label: "ChatGPT", provider: "stub", expected: "native" }]);
		expect(view?.coverage.CI).toEqual({ level: "full", unlocalized: [] });
		expect(Object.keys(view?.coverage ?? {})).toContain("US");
	});

	it("saves the chosen market and reads the next answers from it", async () => {
		await readAnswer("chatgpt", "stub");
		await saveAiMarket(brandId, { country: "SN", language: "fr" });

		const row = await db.query.brands.findFirst({ where: eq(brands.id, brandId) });
		expect(row).toMatchObject({ aiCountry: "SN", aiLanguage: "fr" });

		await readAnswer("chatgpt", "stub");
		const runs = await db
			.select({ country: promptRuns.aiCountry, language: promptRuns.aiLanguage, how: promptRuns.aiLocalization })
			.from(promptRuns)
			.where(eq(promptRuns.brandId, brandId))
			.orderBy(promptRuns.createdAt);
		// The earlier answer keeps the market it was read in.
		expect(runs).toEqual([
			{ country: "CI", language: "fr", how: "native" },
			{ country: "SN", language: "fr", how: "native" },
		]);

		const view = await aiMarketView(brandId, "fr");
		expect(view).toMatchObject({ country: "SN", deduced: false, recent: { runs: 1, unlocalized: [] } });
	});

	it("reports answers a provider couldn't read from the market", async () => {
		await db.insert(promptRuns).values({
			promptId,
			brandId,
			model: "gemini",
			provider: "cloro",
			version: "test",
			webSearchEnabled: true,
			rawOutput: {},
			webQueries: [],
			aiCountry: "SN",
			aiLanguage: "fr",
			aiLocalization: "none",
		});

		const view = await aiMarketView(brandId, "fr");
		expect(view?.recent.unlocalized).toEqual([{ label: "Gemini", runs: 1 }]);
	});

	it("takes the market over the public API, and null goes back to the deduced one", async () => {
		const set = updateBrandBodySchema.parse({ aiCountry: "fr", aiLanguage: "en" });
		const updated = await updateBrand(apiUpdateInputToInternal(brandId, set));
		expect(updated).toMatchObject({ aiCountry: "FR", aiLanguage: "en" });

		expect(updateBrandBodySchema.safeParse({ aiCountry: "XX" }).success).toBe(false);

		const spanish = updateBrandBodySchema.parse({ aiCountry: "us", aiLanguage: "es" });
		expect(await updateBrand(apiUpdateInputToInternal(brandId, spanish))).toMatchObject({
			aiCountry: "US",
			aiLanguage: "es",
		});
		const japanese = updateBrandBodySchema.parse({ aiCountry: "JP", aiLanguage: "ja" });
		expect(await updateBrand(apiUpdateInputToInternal(brandId, japanese))).toMatchObject({
			aiCountry: "JP",
			aiLanguage: "ja",
		});
		expect(updateBrandBodySchema.safeParse({ aiCountry: "JP", aiLanguage: "de" }).success).toBe(false);
		expect(updateBrandBodySchema.safeParse({ aiLanguage: "xx" }).success).toBe(false);

		const reset = updateBrandBodySchema.parse({ aiCountry: null, aiLanguage: null });
		await updateBrand(apiUpdateInputToInternal(brandId, reset));
		const row = await db.query.brands.findFirst({ where: eq(brands.id, brandId) });
		expect(row).toMatchObject({ aiCountry: null, aiLanguage: null });
		if (!row) throw new Error("brand gone");
		expect(buildBrandResult(row)).toMatchObject({ aiCountry: "CI", aiLanguage: "fr" });
	});
});
