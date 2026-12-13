import { afterEach, describe, expect, it, vi } from "vitest";
import { expectedLocalization } from "./index";
import { clearCountryLists, localeInstruction, runLocaleColumns, supportedCountries } from "./localization";

afterEach(() => {
	clearCountryLists();
	vi.restoreAllMocks();
});

describe("localeInstruction", () => {
	it("states where the user is without naming a brand or asking anything", () => {
		const text = localeInstruction({ country: "CI", language: "fr" });
		expect(text).toContain("Côte d’Ivoire (CI)");
		expect(text).toContain("French");
		expect(text).not.toMatch(/\?|recommend|brand|answer in/i);
	});

	it.each([
		[{ country: "US", language: "es" }, "United States (US)", "Spanish"],
		[{ country: "JP", language: "ja" }, "Japan (JP)", "Japanese"],
		[{ country: "AE", language: "ar" }, "United Arab Emirates (AE)", "Arabic"],
		[{ country: "BR", language: "pt" }, "Brazil (BR)", "Portuguese"],
	])("names %o's place and language in English", (locale, place, language) => {
		const text = localeInstruction(locale);
		expect(text).toContain(`approximate location ${place}`);
		expect(text).toContain(`interface language ${language}`);
	});
});

describe("runLocaleColumns", () => {
	it("records the market and how it was honored", () => {
		expect(runLocaleColumns({ country: "SN", language: "fr" }, { method: "native" })).toEqual({
			aiCountry: "SN",
			aiLanguage: "fr",
			aiLocalization: "native",
		});
	});

	it("records a run a provider didn't localize as unlocalized", () => {
		expect(runLocaleColumns({ country: "SN", language: "fr" }, undefined).aiLocalization).toBe("none");
	});
});

describe("supportedCountries", () => {
	it("reads a provider's list once a day", async () => {
		const load = vi.fn().mockResolvedValue(["ci", "SN"]);
		expect(await supportedCountries("p", load, 0)).toEqual(new Set(["CI", "SN"]));
		await supportedCountries("p", load, 1000);
		expect(load).toHaveBeenCalledTimes(1);
		await supportedCountries("p", load, 25 * 60 * 60 * 1000);
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("answers null rather than an empty list when the list can't be read", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(await supportedCountries("p", () => Promise.reject(new Error("down")))).toBeNull();
		expect(await supportedCountries("q", async () => [])).toBeNull();
	});
});

describe("expectedLocalization", () => {
	const CI = { country: "CI", language: "fr" } as const;

	it("tells the settings page which targets read from the market", () => {
		expect(expectedLocalization({ model: "google-ai-mode", provider: "dataforseo", webSearch: true }, CI)).toBe(
			"native",
		);
		expect(expectedLocalization({ model: "chatgpt", provider: "cloro", webSearch: true }, CI)).toBe("varies");
		expect(expectedLocalization({ model: "bing-ai-mode", provider: "searchapi", webSearch: true }, CI)).toBe("none");
		expect(
			expectedLocalization(
				{ model: "claude", provider: "openrouter", webSearch: true, version: "anthropic/claude" },
				CI,
			),
		).toBe("native");
		expect(
			expectedLocalization({ model: "deepseek", provider: "openrouter", webSearch: true, version: "deepseek/x" }, CI),
		).toBe("instruction");
	});
});
