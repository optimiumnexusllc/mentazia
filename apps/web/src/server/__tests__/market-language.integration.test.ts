import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("ONBOARDING_LLM_TARGET", "stub:stub");

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const kit = await import("@workspace/lib/kit");

const HTTP_OK = 200;
const created: string[] = [];

function depsFor(lang: string, searched: string[]) {
	const home = `<!doctype html><html lang="${lang}"><head><title>Acme</title></head><body><h1>Acme</h1></body></html>`;
	return {
		audit: async () => [],
		citedDomains: async () => [],
		fetchPage: async (url: string) => (url === "https://acme.example/" ? { status: HTTP_OK, body: home } : null),
		sitemap: async () => ["https://acme.example/"],
		wikidata: async (url: string) => {
			searched.push(new URL(url).searchParams.get("language") ?? "");
			return { search: [] };
		},
		now: new Date("2026-12-05T12:00:00Z"),
	};
}

afterAll(async () => {
	await Promise.all(created.map((id) => deleteBrand(id)));
	vi.unstubAllEnvs();
});

describe("GEO kit in the market's language", () => {
	it.each([
		["DE", "de", "en"],
		["ES", "es", "en"],
		["JP", "ja", "en"],
		["FR", "fr", "fr"],
		["US", "en", "en"],
	])(
		"for %s (%s), writes fixed wording in %s and marks content in the market's language",
		async (country, language, wording) => {
			const brandId = await createBrand({ name: "Acme", website: "https://acme.example" });
			created.push(brandId);
			await db.update(brands).set({ aiCountry: country, aiLanguage: language }).where(eq(brands.id, brandId));
			const searched: string[] = [];
			const signals = await kit.collectSignals(brandId, {}, depsFor(language, searched));
			expect(signals.brand.language).toBe(wording);
			expect(signals.brand.marketLanguage).toBe(language);
			expect(searched[0]).toBe(language);
			const drafts = kit.draftAssets(signals, { description: "" });
			const text = JSON.stringify(drafts);
			expect(text).toContain(wording === "fr" ? "[à compléter" : "[to complete");
			expect(text).not.toContain(wording === "fr" ? "[to complete" : "[à compléter");
			expect(text).toContain(`"inLanguage":"${language}"`);
		},
	);
});
