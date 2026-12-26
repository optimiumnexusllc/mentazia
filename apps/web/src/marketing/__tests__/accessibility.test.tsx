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
	["home", () => <HomePage />],
	["features", () => <FeaturesPage />],
	["pricing", () => <PricingPage />],
	["guide", () => <GuidePage />],
	["industry", () => <IndustryPage industry={INDUSTRIES[0]} />],
	["location", () => <LocationPage city={CITIES[0]} />],
	["glossary", () => <GlossaryPage />],
	["term", () => <TermPage term={GLOSSARY[0]} />],
	["about", () => <AboutPage />],
	["how it works", () => <HowItWorksPage />],
	["services", () => <GeoServicesPage />],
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

// An element hidden until the site script shows it: matches '<span data-price="xof" hidden="">15 000 FCFA</span>', not '<span>29 €</span>'.
// https://regex101.com/?flavor=javascript&regex=%3Cspan%5Cb%5B%5E%3E%5D%2A%5Cshidden%3D%22%22%5B%5E%3E%5D%2A%3E%5B%5E%3C%5D%2A%3C%5C%2Fspan%3E&flags=g&testString=%3Cspan%20data-price%3D%22xof%22%20hidden%3D%22%22%3E15%20000%20FCFA%3C%2Fspan%3E%0A%3Cspan%3E29%20%E2%82%AC%3C%2Fspan%3E
const HIDDEN_SPAN = /<span\b[^>]*\shidden=""[^>]*>[^<]*<\/span>/g;
// Any tag: matches "<p>", "</a>"; rejects "29 €".
// https://regex101.com/?flavor=javascript&regex=%3C%5B%5E%3E%5D%2B%3E&flags=g&testString=%3Cp%3E%0A%3C%2Fa%3E%0A29%20%E2%82%AC
const TAG = /<[^>]+>/g;

/** The text a visitor sees before any script runs. */
const visibleText = (html: string): string => html.replace(HIDDEN_SPAN, "").replace(TAG, "");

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
		const html = await render("fr", () => <GeoServicesPage />);
		expect(html).toContain("Les champs marqués d’un * sont obligatoires.");
	});

	it("post by themselves to their own page, landing on the error a refused form shows, so the free tools work with no JavaScript", async () => {
		const audit = await render("fr", () => <PublicAuditPage />);
		expect(audit).toContain('action="/audit#audit-error" method="post"');
		expect(audit).toContain('name="url"');
		expect(audit).toContain('name="email"');
		const check = await render("en", () => <AiCheckPage />);
		expect(check).toContain('action="/en/ai-check#check-error" method="post"');
		expect(["brandName", "website", "need", "email"].filter((name) => !check.includes(`name="${name}"`))).toEqual([]);
		const quote = await render("fr", () => <GeoServicesPage />);
		expect(quote).toContain('action="/accompagnement-geo#q-error" method="post"');
		expect(quote).toContain('name="interests"');
	});

	it("come back with what the visitor typed and the field to fix, announced as an alert", async () => {
		const outcome = {
			values: { url: "acme.example", email: "pas-un-email" },
			error: { message: "Saisissez une adresse e-mail valide.", field: "email" },
		};
		const html = await render("fr", () => <PublicAuditPage outcome={outcome} />);
		expect(html).toContain('value="acme.example"');
		expect(html).toContain('id="audit-error" role="alert"');
		expect(html).toMatch(/id="audit-email"[^>]*aria-invalid="true"/);
	});

	it("show a sent quote in place of the form", async () => {
		const html = await render("en", () => (
			<GeoServicesPage outcome={{ values: {}, result: { ok: true, confirmed: true } }} />
		));
		expect(html).toContain("Request sent");
		expect(html).toContain("A confirmation email is on its way.");
		expect(html).not.toContain('action="/en/geo-services"');
	});

	it("announce a confirmation e-mail only when one really went", async () => {
		const html = await render("fr", () => (
			<GeoServicesPage outcome={{ values: {}, result: { ok: true, confirmed: false } }} />
		));
		expect(html).toContain("Demande envoyée");
		expect(html).not.toContain("e-mail de confirmation");
	});

	it("say so when a result's link has expired, and offer the form again", async () => {
		const expired = { values: {}, expired: true };
		const audit = await render("fr", () => <PublicAuditPage outcome={expired} />);
		expect(audit).toContain("Ce résultat a expiré");
		expect(audit).toContain('action="/audit#audit-error"');
		expect(await render("en", () => <AiCheckPage outcome={expired} />)).toContain("This result has expired");
		const quote = await render("fr", () => <GeoServicesPage outcome={expired} />);
		expect(quote).toContain("Une demande déjà envoyée reste bien enregistrée");
		expect(quote).not.toContain("Demande envoyée");
	});

	it("promise no e-mail the free tools never send, and link to how the address is used", async () => {
		for (const [html, policy] of [
			[await render("fr", () => <PublicAuditPage />), '/legal/privacy"'],
			[await render("fr", () => <AiCheckPage />), '/legal/privacy"'],
			[await render("en", () => <PublicAuditPage />), "/legal/privacy?lang=en"],
			[await render("en", () => <AiCheckPage />), "/legal/privacy?lang=en"],
		]) {
			expect(html).not.toMatch(/enverrons|désinscription|we’ll send|unsubscribe/i);
			expect(html).toContain(policy);
		}
	});

	it("say when the live check is unavailable and do not offer to run it", async () => {
		const html = await render("fr", () => <AiCheckPage available={false} />);
		expect(html).toContain("momentanément indisponible");
		expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
	});

	it("keeps live regions ready for the free tools' progress", async () => {
		expect(await render("fr", () => <PublicAuditPage />)).toContain('role="status"');
		expect(await render("en", () => <AiCheckPage />)).toContain('role="status"');
	});
});

describe("conversion copy", () => {
	it("offers mobile money as the self-service payment it is, not as a request by e-mail", async () => {
		const fr = visibleText(await render("fr", () => <PricingPage />));
		expect(fr).toContain("Orange Money, Wave, MTN MoMo ou Moov");
		expect(fr).not.toMatch(/mobile money sur demande|paiement par mobile money \?/);
		const en = visibleText(await render("en", () => <PricingPage />));
		expect(en).toContain("paid from your account where it is offered");
	});

	it("says what, for whom and how much before the first section", async () => {
		const fr = visibleText(await render("fr", () => <HomePage />));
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
