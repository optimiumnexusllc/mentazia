import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { getModelMeta } from "@workspace/config/models";
import { CLOUD_PLATFORMS, PLANS, STANDARD_PLATFORM_MENU } from "@workspace/config/plans";
import type { Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CompareIndexPage, ComparePageView } from "../acquisition/compare-pages";
import { BEST_FAQ, COMPARE_INDEX_INTRO, COMPARE_PAGES } from "../acquisition/comparisons";
import { COMPETITORS, VERIFIED_ON } from "../acquisition/competitors";
import { COUNTRIES } from "../acquisition/countries";
import { CountryPage } from "../acquisition/country-pages";
import { mentaziaColumn } from "../acquisition/mentazia";
import { USE_CASES } from "../acquisition/use-cases";
import { brandSettingsFromEnv, officialFacts } from "../brand/facts";
import { mentaziaLlmsFullTxt, mentaziaLlmsTxt } from "../brand/llms";
import { FEATURES, HOME_FAQ } from "../content";
import {
	ENGINE_COUNT,
	engineLabel,
	GROUNDED_ONLY_ENGINE_IDS,
	PICKABLE_ENGINE_IDS,
	PICKS_PER_BRAND,
	TRACKED_ENGINE_IDS,
	UNTRACKED_ENGINE_IDS,
} from "../engines";
import { llmsFullTxt, llmsTxt } from "../feeds";
import { GUIDE_FAQ, GUIDE_SECTIONS } from "../guide";
import { FeaturesPage, HomePage, PricingPage } from "../pages-main";
import { MethodologyPage } from "../pages-proof";
import { GeoServicesPage, HowItWorksPage } from "../pages-services";
import { PRICING_FAQ } from "../pricing-faq";
import { ARTICLES } from "../resources/articles";
import { HOW_FAQ, HOW_STEPS, SERVICES_FAQ } from "../services-content";
import { AiCheckPage } from "../tools/ai-check-page";
import { AUDIT_FAQ } from "../tools/audit-faq";
import { PublicAuditPage } from "../tools/audit-page";

vi.mock("@/components/logo", () => ({ Logo: () => null }));

const LOCALES: Locale[] = ["fr", "en"];

/**
 * A count of AI engines: matches "12 IA", "13 AI engines", "4 plateformes"; rejects "14 robots IA", "14 AI crawlers".
 * https://regex101.com/?flavor=javascript&regex=%5Cb%28%5Cd%2B%29%5Cs%2B%28%3F%3AIA%7CAIs%3F%5Cb%7CAI%20engines%7Cmoteurs%7Cengines%7Cplateformes%7Cplatforms%29%28%3F%21%5Cs%2B%28%3F%3Acrawlers%7Crobots%7Cbots%29%29&testString=12%20IA%0A13%20AI%20engines%0A14%20robots%20IA%0A14%20AI%20crawlers
 */
const ENGINE_COUNT_CLAIM =
	/\b(\d+)\s+(?:IA|AIs?\b|AI engines|moteurs|engines|plateformes|platforms)(?!\s+(?:crawlers|robots|bots))/g;
/**
 * Mentazia saying it does not track something: matches "Mentazia ne suit pas Copilot"; rejects "Mentazia suit Copilot".
 * https://regex101.com/?flavor=javascript&regex=ne%20suit%20pas%7Cne%20suivons%20pas%7Cn%E2%80%99est%20plus%20suivi%7Cdoes%20not%20track%7Cdo%20not%20track%7Cno%20longer%20tracked&testString=Mentazia%20ne%20suit%20pas%20Copilot%0AMentazia%20suit%20Copilot
 */
const NEGATION = /ne suit pas|ne suivons pas|n’est plus suivi|does not track|do not track|no longer tracked/i;
/**
 * Sentence and table-cell boundaries, so a competitor's cell never runs into Mentazia's:
 * splits "Un. Deux ; trois ¶ quatre"; leaves "sans coupure" whole.
 * https://regex101.com/?flavor=javascript&regex=%28%3F%3C%3D%5B.%21%3F%5D%29%5Cs%2B%7C%5Cs%3B%5Cs%7C%3B%5Cs%7C%C2%B6&testString=Un.%20Deux%20%3B%20trois%20%C2%B6%20quatre%0Asans%20coupure
 */
const BOUNDARY = /(?<=[.!?])\s+|\s;\s|;\s|¶|\n/;
/**
 * An HTML tag: matches `<p class="x">`; rejects "1 < 2".
 * https://regex101.com/?flavor=javascript&regex=%3C%5B%5E%3E%5D%2B%3E&testString=%3Cp%20class%3D%22x%22%3Etexte%3C%2Fp%3E%0A1%20%3C%202
 */
const TAG = /<[^>]+>/g;
/**
 * A run of whitespace: matches "a  b"; rejects "ab".
 * https://regex101.com/?flavor=javascript&regex=%5Cs%2B&testString=a%20%20b%0Aab
 */
const SPACES = /\s+/g;
/** The cell marker pages are flattened with, between tags. */
const CELL = " ¶ ";

/** Every label a page could use for an engine Mentazia no longer sells: "Microsoft Copilot", "Copilot". */
const untrackedNames = UNTRACKED_ENGINE_IDS.flatMap((model) => {
	const label = getModelMeta(model).label;
	return [label, label.split(" ").at(-1) ?? label];
});

const textOf = (html: string) => html.replace(TAG, CELL).replace(SPACES, " ");

/** A run of article inlines (text, bold, link) read as the one sentence it renders as. */
const isInlineRun = (value: unknown[]): value is Array<{ text: string }> =>
	value.length > 0 && value.every((item) => typeof item === "object" && item !== null && "kind" in item);

function stringsIn(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (Array.isArray(value) && isInlineRun(value)) return [value.map((item) => item.text).join("")];
	if (Array.isArray(value)) return value.flatMap(stringsIn);
	if (value && typeof value === "object") return Object.values(value).flatMap(stringsIn);
	return [];
}

const sentences = (texts: readonly string[]) =>
	texts.flatMap((text) => text.split(BOUNDARY)).map((sentence) => sentence.trim());

async function renderRouted(locale: Locale, page: () => ReactNode): Promise<string> {
	const rootRoute = createRootRoute();
	const pageRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: () => page() });
	const router = createRouter({
		routeTree: rootRoute.addChildren([pageRoute]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
		isServer: true,
	});
	await router.load();
	return runWithLocale(locale, () =>
		renderToString(
			<QueryClientProvider client={new QueryClient()}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		),
	);
}

const ROUTED_PAGES: ReadonlyArray<() => ReactNode> = [
	() => <HomePage initialCurrency={{ currency: "xof", chosen: false }} />,
	() => <FeaturesPage />,
	() => <PricingPage initialCurrency={{ currency: "eur", chosen: false }} />,
	() => <HowItWorksPage />,
	() => <GeoServicesPage initialCurrency={{ currency: "usd", chosen: false }} />,
	() => <MethodologyPage />,
	() => <PublicAuditPage />,
	() => <AiCheckPage />,
];

function staticPages(locale: Locale): string[] {
	const elements = [
		createElement(CompareIndexPage),
		...COMPARE_PAGES.map((page) => createElement(ComparePageView, { page })),
		...COUNTRIES.map((country) => createElement(CountryPage, { country })),
	];
	return elements.map((element) => runWithLocale(locale, () => renderToStaticMarkup(element)));
}

/** The audit FAQ's answers about Mentazia itself, after the ones about GEO in general. */
const AUDIT_FAQ_ABOUT_MENTAZIA = AUDIT_FAQ.filter(
	(faq) => faq.q.fr.includes("Mentazia") || faq.q.fr.includes("moteurs"),
);

/** What Mentazia says about itself, where every sentence is a claim about the product. */
async function ownClaims(locale: Locale): Promise<string[]> {
	const productPages = await Promise.all(ROUTED_PAGES.map((page) => renderRouted(locale, page)));
	return [
		...productPages.map(textOf),
		...HOME_FAQ.map((faq) => faq.a[locale]),
		...FEATURES.map((feature) => feature.text[locale]),
		...PRICING_FAQ.map((faq) => faq.a[locale]),
		...AUDIT_FAQ_ABOUT_MENTAZIA.map((faq) => faq.a[locale]),
		...HOW_STEPS.map((step) => step.summary[locale]),
		...Object.values(mentaziaColumn()).map((value) => value[locale]),
		...COMPETITORS.flatMap((competitor) => competitor.mentaziaEdge.map((edge) => edge[locale])),
		...stringsIn(officialFacts(brandSettingsFromEnv({})).map((fact) => fact.value[locale])),
	];
}

/** Everything else the public site publishes, where only sentences naming Mentazia are claims about it. */
function publicText(locale: Locale): string[] {
	const settings = brandSettingsFromEnv({});
	return [
		...staticPages(locale).map(textOf),
		llmsTxt(),
		llmsFullTxt(),
		mentaziaLlmsTxt(settings),
		mentaziaLlmsFullTxt(settings),
		...stringsIn(ARTICLES.map((article) => article.body[locale])),
		...stringsIn([GUIDE_SECTIONS, GUIDE_FAQ, HOW_FAQ, SERVICES_FAQ, BEST_FAQ, COMPARE_INDEX_INTRO, USE_CASES]),
		...stringsIn(COMPETITORS.map((competitor) => [competitor.faq, competitor.mentaziaBestFor])),
	];
}

const ALLOWED_COUNTS = new Set([ENGINE_COUNT, PICKABLE_ENGINE_IDS.length, PICKS_PER_BRAND]);

/** Engine counts a sentence announces for Mentazia that the catalog does not back. */
function wrongCounts(sentence: string): number[] {
	return [...sentence.matchAll(ENGINE_COUNT_CLAIM)]
		.map((match) => Number(match[1]))
		.filter((count) => !ALLOWED_COUNTS.has(count));
}

/** Engines a sentence says Mentazia tracks although the catalog does not sell them. */
function untrackedNamed(sentence: string): string[] {
	if (NEGATION.test(sentence)) return [];
	return untrackedNames.filter((name) => sentence.includes(name));
}

const aboutMentazia = (sentence: string) => sentence.includes("Mentazia");

/** In a sentence that also describes another tool, Mentazia's own figures come after its name. */
const fromMentazia = (sentence: string) => sentence.slice(sentence.indexOf("Mentazia"));

function violations(own: readonly string[], all: readonly string[]): string[] {
	const mentioning = sentences(all).filter(aboutMentazia);
	const claimed = [...sentences(own), ...mentioning];
	const counted = [...sentences(own), ...mentioning.map(fromMentazia)];
	return [
		...counted.flatMap((sentence) => wrongCounts(sentence).map((count) => `${count} engines: ${sentence}`)),
		...claimed.flatMap((sentence) => untrackedNamed(sentence).map((name) => `${name}: ${sentence}`)),
	];
}

describe("engines named on the public site", () => {
	it("are the ones the plan catalog sells, with the plan rules the catalog sets", () => {
		expect(TRACKED_ENGINE_IDS).toEqual(Object.keys(CLOUD_PLATFORMS));
		expect(ENGINE_COUNT).toBe(Object.keys(CLOUD_PLATFORMS).length);
		expect(PICKABLE_ENGINE_IDS).toEqual(STANDARD_PLATFORM_MENU);
		expect(PICKS_PER_BRAND).toBe(PLANS.basic.platformPicks);
		expect(PLANS.basic.premiumAddonAvailable).toBe(false);
		expect(GROUNDED_ONLY_ENGINE_IDS.map((model) => CLOUD_PLATFORMS[model])).toEqual(
			GROUNDED_ONLY_ENGINE_IDS.map(() => expect.objectContaining({ premium: true })),
		);
		expect(GROUNDED_ONLY_ENGINE_IDS.some((model) => CLOUD_PLATFORMS[model].access)).toBe(false);
		expect(UNTRACKED_ENGINE_IDS).toContain("copilot");
	});

	it("flag a page that announces an untracked engine or another engine count", () => {
		const copilot = getModelMeta("copilot").label;
		const wrongCount = ENGINE_COUNT + 1;
		expect(
			violations(
				[`${wrongCount} moteurs d’IA suivis`, `ChatGPT, Gemini et ${copilot}, selon votre offre.`],
				[`Mentazia propose ${ENGINE_COUNT} plateformes, dont Copilot, Mistral et Kimi.`],
			),
		).toEqual([
			`${wrongCount} engines: ${wrongCount} moteurs d’IA suivis`,
			`${copilot}: ChatGPT, Gemini et ${copilot}, selon votre offre.`,
			`Copilot: ChatGPT, Gemini et ${copilot}, selon votre offre.`,
			`Copilot: Mentazia propose ${ENGINE_COUNT} plateformes, dont Copilot, Mistral et Kimi.`,
		]);
		expect(violations([], ["Mentazia ne suit pas l’application Copilot, qui demande une connexion."])).toEqual([]);
	});

	it.each(LOCALES)(
		"never announce an engine Mentazia does not track, nor another engine count (%s)",
		async (locale) => {
			const all = publicText(locale);
			expect(violations(await ownClaims(locale), all)).toEqual([]);
		},
	);

	it.each(LOCALES)("list every tracked engine on the home page (%s)", async (locale) => {
		const home = await renderRouted(locale, ROUTED_PAGES[0]);
		expect(TRACKED_ENGINE_IDS.filter((model) => !home.includes(engineLabel(model)))).toEqual([]);
		expect(textOf(home)).toContain(String(ENGINE_COUNT));
	});

	it("date the comparison from one constant, with no source read after it", () => {
		const sources = COMPETITORS.flatMap((competitor) => competitor.sources);
		expect(sources.filter((source) => !source.checkedOn || source.checkedOn > VERIFIED_ON)).toEqual([]);
	});
});
