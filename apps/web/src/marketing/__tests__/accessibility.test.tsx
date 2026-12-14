import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import type { Locale } from "@workspace/i18n";
import { runWithLocale } from "@workspace/i18n/server";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CITIES, GLOSSARY, INDUSTRIES } from "../content";
import { AboutPage, GlossaryPage, GuidePage, IndustryPage, LocationPage, TermPage } from "../pages-content";
import { FeaturesPage, HomePage, PricingPage } from "../pages-main";
import { MethodologyPage } from "../pages-proof";
import { GeoServicesPage, HowItWorksPage } from "../pages-services";
import { AiCheckPage } from "../tools/ai-check-page";
import { PublicAuditPage } from "../tools/audit-page";

async function render(locale: Locale, page: () => ReactNode): Promise<string> {
	const rootRoute = createRootRoute();
	const pageRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: () => page() });
	const router = createRouter({
		routeTree: rootRoute.addChildren([pageRoute]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
		isServer: true,
	});
	await router.load();
	const queryClient = new QueryClient();
	return runWithLocale(locale, () =>
		renderToString(
			<QueryClientProvider client={queryClient}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		),
	);
}

const PAGES: ReadonlyArray<readonly [string, () => ReactNode]> = [
	["home", () => <HomePage initialCurrency={{ currency: "xof", chosen: false }} />],
	["features", () => <FeaturesPage />],
	["pricing", () => <PricingPage initialCurrency={{ currency: "eur", chosen: false }} />],
	["guide", () => <GuidePage />],
	["industry", () => <IndustryPage industry={INDUSTRIES[0]} />],
	["location", () => <LocationPage city={CITIES[0]} />],
	["glossary", () => <GlossaryPage />],
	["term", () => <TermPage term={GLOSSARY[0]} />],
	["about", () => <AboutPage />],
	["how it works", () => <HowItWorksPage />],
	["services", () => <GeoServicesPage initialCurrency={{ currency: "usd", chosen: false }} />],
	["methodology", () => <MethodologyPage />],
	["audit", () => <PublicAuditPage />],
	["ai check", () => <AiCheckPage />],
];

/** Patterns over the server-rendered HTML, which React writes with lowercase tags and double quotes. */
const PATTERN = {
	// Accepts `<h2 class="x">` or `role="heading" aria-level="3"`; rejects `<header>`.
	heading: /<h([1-6])\b|role="heading" aria-level="([1-6])"/g,
	// Accepts `<input id="a" required=""/>`; rejects `<label for="a">`.
	field: /<(?:input|select|textarea)\b[^>]*>/g,
	// Accepts `<label for="audit-url">` (captures "audit-url"); rejects `<label>`.
	labelFor: /<label[^>]*\bfor="([^"]+)"/g,
	// Accepts ` id="audit-url"` (captures "audit-url"); rejects `data-id="x"`.
	id: /\sid="([^"]+)"/,
	// Accepts `type="checkbox"` or `aria-labelledby="t"`; rejects `type="email"`.
	exempt: /type="(?:hidden|radio|checkbox)"|aria-label(?:ledby)?="/,
	// Accepts `<img src="/a.svg" alt=""/>`; rejects `<imgx>`.
	image: /<img\b[^>]*>/g,
} as const;

const occurrences = (html: string, needle: string): number => html.split(needle).length - 1;

const headingLevels = (html: string): readonly number[] =>
	[...html.matchAll(PATTERN.heading)].map((match) => Number(match[1] ?? match[2]));

const skippedLevels = (levels: readonly number[]): readonly number[] =>
	levels.filter((level, index) => index > 0 && level > levels[index - 1] + 1);

function unlabelledFields(html: string): readonly string[] {
	const labelled = new Set([...html.matchAll(PATTERN.labelFor)].map((match) => match[1]));
	return [...html.matchAll(PATTERN.field)]
		.map((match) => match[0])
		.filter((tag) => !PATTERN.exempt.test(tag))
		.filter((tag) => !labelled.has(tag.match(PATTERN.id)?.[1] ?? ""));
}

const imagesWithoutAlt = (html: string): readonly string[] =>
	[...html.matchAll(PATTERN.image)].map((match) => match[0]).filter((tag) => !tag.includes(" alt="));

describe.each(["fr", "en"] as const)("public pages in %s", (locale) => {
	it.each(PAGES)("%s keeps its landmarks, headings and labels", async (_name, page) => {
		const html = await render(locale, page);

		expect(occurrences(html, "<main"), "exactly one main landmark").toBe(1);
		expect(html).toContain('<main id="contenu"');
		expect(html.indexOf('href="#contenu"'), "skip link before the header").toBeLessThan(html.indexOf("<header"));
		expect(occurrences(html, "<header")).toBe(1);
		expect(occurrences(html, "<footer")).toBe(1);

		const levels = headingLevels(html);
		expect(levels.filter((level) => level === 1)).toHaveLength(1);
		expect(levels[0]).toBe(1);
		expect(skippedLevels(levels)).toEqual([]);

		expect(unlabelledFields(html)).toEqual([]);
		expect(imagesWithoutAlt(html)).toEqual([]);
	});
});

describe("navigation", () => {
	it("names the skip link, logo link and mobile menu in the page's language", async () => {
		const fr = await render("fr", () => <AboutPage />);
		const en = await render("en", () => <AboutPage />);
		expect(fr).toContain('aria-label="Mentazia, accueil"');
		expect(en).toContain('aria-label="Mentazia, home"');
		expect(fr).toContain("Aller au contenu");
		expect(en).toContain("Skip to content");
		expect(fr).toContain('aria-label="Menu de navigation"');
		expect(en).toContain('aria-label="Navigation menu"');
	});
});

describe("forms", () => {
	it("explains the quote form's required marker in text", async () => {
		const html = await render("fr", () => <GeoServicesPage initialCurrency={{ currency: "eur", chosen: false }} />);
		expect(html).toContain("Les champs marqués d’un * sont obligatoires.");
	});

	it("keeps live regions ready for the free tools' progress", async () => {
		expect(await render("fr", () => <PublicAuditPage />)).toContain('role="status"');
		expect(await render("en", () => <AiCheckPage />)).toContain('role="status"');
	});
});

describe("conversion copy", () => {
	it("says what, for whom and how much before the first section", async () => {
		const fr = await render("fr", () => <HomePage initialCurrency={{ currency: "eur", chosen: false }} />);
		const hero = fr.slice(0, fr.indexOf("Le nouveau bouche-à-oreille"));
		expect(hero).toContain("Pour les marques et les agences");
		expect(hero).toContain("offres payantes dès");
		expect(hero).toContain("€ par mois");
		expect(hero).toContain("Tester ma marque gratuitement");
	});

	it.each(["fr", "en"] as const)("claims no clients or testimonials in %s", async (locale) => {
		const html = (await render(locale, () => <HomePage />)).toLowerCase();
		const claims = ["témoignage", "testimonial", "nos clients disent", "trusted by", "ils nous font confiance"];
		expect(claims.filter((claim) => html.includes(claim))).toEqual([]);
	});
});
