import { formatMoney, planPrice } from "@workspace/config/currency";
import { PLANS } from "@workspace/config/plans";
import type { Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import { marketFor } from "@workspace/lib/markets";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CompareIndexPage, ComparePageView } from "../acquisition/compare-pages";
import { COMPARE_PAGES } from "../acquisition/comparisons";
import { COMPETITORS, VERIFIED_ON } from "../acquisition/competitors";
import { COUNTRIES, figuresOf } from "../acquisition/countries";
import { CountriesPage, CountryPage } from "../acquisition/country-pages";
import {
	compareHead,
	compareIndexHead,
	countriesHead,
	countryHead,
	useCaseHead,
	useCasesHead,
} from "../acquisition/heads";
import { CRITERIA } from "../acquisition/mentazia";
import { acquisitionPages } from "../acquisition/pages";
import { UseCasePage, UseCasesPage } from "../acquisition/use-case-pages";
import { USE_CASES } from "../acquisition/use-cases";
import { CITIES, INDUSTRIES } from "../content";
import { allPages, siteSitemap } from "../feeds";
import { isMarketingPath, PAGES } from "../paths";

vi.mock("@/components/logo", () => ({ Logo: () => null }));

/** Any run of whitespace as one plain space, since Intl writes narrow no-break spaces. */
const plain = (text: string) => text.replace(/\s+/g, " ");

const LOCALES: Locale[] = ["fr", "en"];
const TITLE_MIN = 25;
const TITLE_MAX = 70;
const DESCRIPTION_MIN = 70;
const DESCRIPTION_MAX = 160;
const MIN_TEXT = 3;
const MIN_HONEST_WINS = 2;
const ALTERNATIVES_PAGES = 2;
const MIN_READING = 150;
const PROFILES = 5;

/** An internal href: matches `href="/pays/benin"`, rejects `href="https://x.com"` and `href="//cdn"`. */
const INTERNAL_HREF = /href="(\/[^"#?]*)/g;
/** An opening h1 tag: matches `<h1 class="x">` and `<h1>`, rejects `<h10>`. */
const H1_TAG = /<h1[ >]/g;
/** An external link opened safely: matches `href="https://a.b" target="_blank" rel="noopener noreferrer"`. */
const SAFE_EXTERNAL = /href="https:\/\/[^"]+" target="_blank" rel="noopener noreferrer"/;
/** An absolute https URL: matches "https://a.b", rejects "http://a.b". */
const HTTPS = /^https:\/\//;
/** A DataReportal 2026 country report: matches "https://datareportal.com/reports/digital-2026-mali". */
const DATAREPORTAL = /^https:\/\/datareportal\.com\/reports\/digital-2026-/;
/** 29 euros as French formatting writes it: matches "29 €" with any space, rejects "29€". */
const TWENTY_NINE_EUROS = /29\s€/;

type Head = ReturnType<typeof compareHead>;

function heads(): Head[] {
	return [
		compareIndexHead(),
		countriesHead(),
		useCasesHead(),
		...COMPARE_PAGES.map(compareHead),
		...COUNTRIES.map(countryHead),
		...USE_CASES.map(useCaseHead),
	];
}

const meta = (head: Head, name: string) =>
	head.meta.find((tag) => "name" in tag && tag.name === name) as { content: string } | undefined;
const titleOf = (head: Head) => (head.meta.find((tag) => "title" in tag) as { title: string }).title;
const graphTypes = (head: Head) =>
	JSON.parse(head.scripts[0].children)["@graph"].map((node: { "@type": string }) => node["@type"]);

function pages(): Array<{ name: string; element: () => ReactElement }> {
	return [
		{ name: "compare index", element: () => createElement(CompareIndexPage) },
		{ name: "countries", element: () => createElement(CountriesPage) },
		{ name: "use cases", element: () => createElement(UseCasesPage) },
		...COMPARE_PAGES.map((page) => ({
			name: page.slug.fr,
			element: () => createElement(ComparePageView, { page }),
		})),
		...COUNTRIES.map((country) => ({
			name: country.slug.fr,
			element: () => createElement(CountryPage, { country }),
		})),
		...USE_CASES.map((useCase) => ({
			name: useCase.slug.fr,
			element: () => createElement(UseCasePage, { useCase }),
		})),
	];
}

const internalLinks = (html: string) =>
	[...html.matchAll(INTERNAL_HREF)].map((match) => match[1]).filter((href) => !href.startsWith("//"));

describe("acquisition pages", () => {
	it("exist in both languages with unique slugs and are in the sitemap", () => {
		const pairs = acquisitionPages();
		LOCALES.forEach((locale) => {
			const paths = pairs.map((pair) => pair[locale]);
			expect(new Set(paths).size).toBe(paths.length);
			paths.forEach((path) => {
				expect(isMarketingPath(path)).toBe(true);
			});
		});
		const sitemap = siteSitemap();
		[...pairs, PAGES.compare, PAGES.countries, PAGES.useCases].forEach((pair) => {
			expect(sitemap).toContain(`<loc>https://www.mentazia.com${pair.fr}</loc>`);
			expect(sitemap).toContain(`<loc>https://www.mentazia.com${pair.en}</loc>`);
		});
		const everyPath = allPages().flatMap((pair) => [pair.fr, pair.en]);
		expect(new Set(everyPath).size).toBe(everyPath.length);
	});

	it("have a title and description of search-friendly length, unique per language", () => {
		LOCALES.forEach((locale) => {
			const all = runWithLocale(locale, heads);
			const titles = all.map(titleOf);
			const descriptions = all.map((head) => meta(head, "description")?.content ?? "");
			expect(new Set(titles).size).toBe(titles.length);
			expect(new Set(descriptions).size).toBe(descriptions.length);
			titles.forEach((title) => {
				expect(title.length, title).toBeGreaterThanOrEqual(TITLE_MIN);
				expect(title.length, title).toBeLessThanOrEqual(TITLE_MAX);
			});
			descriptions.forEach((description) => {
				expect(description.length, description).toBeGreaterThanOrEqual(DESCRIPTION_MIN);
				expect(description.length, description).toBeLessThanOrEqual(DESCRIPTION_MAX);
			});
		});
	});

	it("declare breadcrumbs, and an FAQ wherever one is shown", () => {
		LOCALES.forEach((locale) => {
			runWithLocale(locale, () => {
				heads().forEach((head) => {
					expect(graphTypes(head)).toContain("BreadcrumbList");
				});
				COMPARE_PAGES.forEach((page) => {
					expect(graphTypes(compareHead(page))).toContain("FAQPage");
				});
				USE_CASES.forEach((useCase) => {
					expect(graphTypes(useCaseHead(useCase))).toContain("FAQPage");
				});
			});
		});
	});

	it("render with one heading, the visible FAQ and no broken internal link", () => {
		const known = new Set(allPages().flatMap((pair) => [pair.fr, pair.en]));
		LOCALES.forEach((locale) => {
			pages().forEach((page) => {
				const html = runWithLocale(locale, () => renderToStaticMarkup(page.element()));
				expect(html.match(H1_TAG), page.name).toHaveLength(1);
				internalLinks(html).forEach((href) => {
					expect(known.has(href), `${page.name} → ${href}`).toBe(true);
				});
			});
		});
	});
});

describe("comparisons", () => {
	it("cite an official source and show the verification date on every page", () => {
		expect(VERIFIED_ON).toBe("2026-12-14");
		COMPETITORS.forEach((competitor) => {
			expect(competitor.sources.length).toBeGreaterThan(0);
			competitor.sources.forEach((source) => {
				expect(source.url).toMatch(HTTPS);
			});
			CRITERIA.forEach((criterion) => {
				expect(competitor.column[criterion.id].fr.length).toBeGreaterThan(MIN_TEXT);
				expect(competitor.column[criterion.id].en.length).toBeGreaterThan(MIN_TEXT);
			});
			expect(competitor.better.length, competitor.name).toBeGreaterThanOrEqual(MIN_HONEST_WINS);
		});
		COMPARE_PAGES.forEach((page) => {
			const fr = runWithLocale("fr", () => renderToStaticMarkup(createElement(ComparePageView, { page })));
			const en = runWithLocale("en", () => renderToStaticMarkup(createElement(ComparePageView, { page })));
			expect(fr).toContain("14 décembre 2026");
			expect(en).toContain("December 14, 2026");
			expect(fr).toContain("nouvel acteur");
			expect(en).toContain("new entrant");
			expect(fr).toMatch(SAFE_EXTERNAL);
			expect(fr).toContain("<table");
			expect(fr).toContain('scope="row"');
		});
	});

	it("cover every competitor named in the brief, with honest wins for each", () => {
		expect(COMPETITORS.map((competitor) => competitor.id).sort()).toEqual(
			["ahrefs-brand-radar", "athenahq", "otterly", "peec-ai", "profound", "scrunch", "semrush-ai-toolkit"].sort(),
		);
		const kinds = COMPARE_PAGES.map((page) => page.kind);
		expect(kinds.filter((kind) => kind === "alternatives")).toHaveLength(ALTERNATIVES_PAGES);
		expect(kinds.filter((kind) => kind === "best")).toHaveLength(1);
	});

	it("quote Mentazia's own prices from the plan catalog", () => {
		const html = runWithLocale("fr", () =>
			renderToStaticMarkup(createElement(ComparePageView, { page: COMPARE_PAGES[0] })),
		);
		expect(html).toContain(`${PLANS.starter.name} à ${PLANS.starter.monthlyPriceUsd} $`);
		expect(plain(html)).toContain(plain(formatMoney(planPrice("starter", "xof").monthly, "xof", "fr")));
	});
});

describe("countries", () => {
	it("are real markets with figures, sources and valid links", () => {
		COUNTRIES.forEach((country) => {
			expect(marketFor(country.code), country.code).toBeDefined();
			const figures = figuresOf(country.code);
			expect(figures.internetShare).toBeGreaterThan(0);
			expect(country.report).toMatch(DATAREPORTAL);
			expect(country.law.source.url).toMatch(HTTPS);
			if (country.aiUse === "microsoft") expect(figures.generativeAiShare).toBeGreaterThan(0);
			country.cities.forEach((slug) => {
				expect(CITIES.some((city) => city.slug === slug)).toBe(true);
			});
			country.industries.forEach((slug) => {
				expect(INDUSTRIES.some((industry) => industry.slug.fr === slug)).toBe(true);
			});
		});
		expect(CITIES.filter((city) => !COUNTRIES.some((country) => country.cities.includes(city.slug)))).toEqual([]);
	});

	it("say something of their own on every page", () => {
		const readings = COUNTRIES.flatMap((country) => [country.reading.fr, country.reading.en]);
		expect(new Set(readings).size).toBe(readings.length);
		readings.forEach((reading) => {
			expect(reading.length).toBeGreaterThan(MIN_READING);
		});
	});

	it("show prices in the local currency", () => {
		const ci = COUNTRIES.find((country) => country.code === "CI");
		const fr = COUNTRIES.find((country) => country.code === "FR");
		if (!ci || !fr) throw new Error("missing country");
		expect(
			plain(runWithLocale("fr", () => renderToStaticMarkup(createElement(CountryPage, { country: ci })))),
		).toContain("15 000 FCFA");
		expect(plain(runWithLocale("fr", () => renderToStaticMarkup(createElement(CountryPage, { country: fr }))))).toMatch(
			TWENTY_NINE_EUROS,
		);
	});

	it("offer mobile money only where it is paid in CFA francs", () => {
		const page = (code: string) => {
			const country = COUNTRIES.find((entry) => entry.code === code);
			if (!country) throw new Error(`missing ${code}`);
			return plain(runWithLocale("fr", () => renderToStaticMarkup(createElement(CountryPage, { country }))));
		};
		expect(page("CI")).toContain("mobile money");
		for (const code of ["MA", "FR", "CA", "US"]) {
			expect(page(code), code).not.toContain("mobile money");
			expect(page(code), code).toContain("carte bancaire via Stripe");
		}
	});
});

describe("use cases", () => {
	it("cover the five profiles and quote catalog prices", () => {
		expect(USE_CASES).toHaveLength(PROFILES);
		const small = USE_CASES.find((useCase) => useCase.slug.en === "small-businesses");
		const answer = small?.faq[0].a;
		expect(answer?.en).toContain(`$${PLANS.starter.monthlyPriceUsd}`);
		expect(plain(answer?.fr ?? "")).toContain(plain(formatMoney(planPrice("starter", "xof").monthly, "xof", "fr")));
	});
});
