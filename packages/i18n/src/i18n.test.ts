import { afterEach, describe, expect, it } from "vitest";
import { getLocale, intlLocale, readLocaleCookie, resolveLocale, setServerLocaleResolver } from "./locale";
import { localizeProps } from "./localize-props";
import { t, tl, translateTo } from "./translate";

afterEach(() => setServerLocaleResolver(() => undefined));

describe("resolveLocale", () => {
	it("prefers the saved choice", () => {
		expect(resolveLocale({ cookie: "a=1; mentazia_locale=en", acceptLanguage: "fr-FR" })).toBe("en");
	});

	it("falls back to the first supported browser language", () => {
		expect(resolveLocale({ acceptLanguage: "de-DE,en-US;q=0.8,fr;q=0.5" })).toBe("en");
		expect(resolveLocale({ acceptLanguage: "fr-CI,fr;q=0.9" })).toBe("fr");
	});

	it("defaults to French", () => {
		expect(resolveLocale({})).toBe("fr");
	});

	it("ignores an unknown saved value", () => {
		expect(readLocaleCookie("mentazia_locale=de")).toBeUndefined();
	});
});

describe("translateTo", () => {
	it("keeps French as the source", () => {
		expect(translateTo("fr", "Tableau de bord")).toBe("Tableau de bord");
	});

	it("translates exact strings and keeps surrounding spaces", () => {
		expect(translateTo("en", "Tableau de bord")).toBe("Dashboard");
		expect(translateTo("en", " Tableau de bord ")).toBe(" Dashboard ");
	});

	it("fills numeric patterns", () => {
		expect(translateTo("en", "il y a 5 min")).toBe("5m ago");
	});

	it("leaves unknown text alone", () => {
		expect(translateTo("en", "Ivoire Café")).toBe("Ivoire Café");
	});
});

describe("current locale", () => {
	it("follows the server resolver", () => {
		setServerLocaleResolver(() => "en");
		expect(getLocale()).toBe("en");
		expect(t("Paramètres")).toBe("Settings");
		expect(tl("Bonjour", "Hello")).toBe("Hello");
	});
});

describe("localizeProps", () => {
	it("translates children and text props in English only", () => {
		setServerLocaleResolver(() => "en");
		const props = { children: ["Paramètres", 3], placeholder: "Rechercher un prompt…", className: "Paramètres" };
		expect(localizeProps("div", props)).toEqual({
			children: ["Settings", 3],
			placeholder: "Search prompts...",
			className: "Paramètres",
		});
	});

	it("returns the same object when nothing changes", () => {
		setServerLocaleResolver(() => "fr");
		const props = { children: "Paramètres" };
		expect(localizeProps("div", props)).toBe(props);
	});

	it("never touches code blocks", () => {
		setServerLocaleResolver(() => "en");
		const props = { children: "Paramètres" };
		expect(localizeProps("code", props)).toBe(props);
	});
});

describe("intlLocale", () => {
	it("formats dates day-first in both languages", () => {
		const date = new Date(Date.UTC(2026, 2, 4));
		const options = { timeZone: "UTC" } as const;
		expect(date.toLocaleDateString(intlLocale("fr"), options)).toBe("04/03/2026");
		expect(date.toLocaleDateString(intlLocale("en"), options)).toBe("04/03/2026");
	});

	it("follows the request's language", () => {
		setServerLocaleResolver(() => "en");
		expect(intlLocale()).toBe("en-GB");
		setServerLocaleResolver(() => "fr");
		expect(intlLocale()).toBe("fr-FR");
	});
});
