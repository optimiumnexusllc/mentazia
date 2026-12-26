import {
	ACTIVATABLE_PROVIDERS,
	MOBILE_MONEY_PROVIDER_LABELS,
	PREPAID_GRACE_DAYS,
} from "@workspace/config/mobile-money";
import { LOCALES } from "@workspace/i18n";
import { describe, expect, it } from "vitest";
import { requestLocale } from "@/lib/site-routing";
import { appSitemap } from "@/marketing/feeds";
import { LEGAL_CONTENT, legalDocument, legalOperatorFromEnv, legalPageHead, legalPageHeaders } from "../legal-content";

const text = (slug: string, env: Record<string, string> = {}) => {
	const doc = legalDocument(slug, legalOperatorFromEnv(env));
	return LOCALES.map((locale) =>
		[
			doc?.title[locale],
			doc?.intro[locale],
			...(doc?.sections ?? []).flatMap((section) => [section.heading[locale], ...section.paragraphs[locale]]),
		].join("\n"),
	);
};

describe("legal pages", () => {
	it("name every processor the platform actually sends personal data to", () => {
		for (const page of text("subprocessors")) {
			for (const provider of ACTIVATABLE_PROVIDERS) expect(page).toContain(MOBILE_MONEY_PROVIDER_LABELS[provider]);
			for (const name of ["Stripe", "Resend", "OpenRouter", "DataForSEO", "Sentry", "PageSpeed", "Search Console"]) {
				expect(page).toContain(name);
			}
		}
	});

	it("say what the AI check, the quote form and mobile money collect, and every cookie the site sets", () => {
		const [privacyFr] = text("privacy");
		expect(privacyFr).toContain("Test IA gratuit");
		expect(privacyFr).toContain("Demande de devis");
		expect(privacyFr).toContain("numéro de téléphone du portefeuille");
		expect(privacyFr).not.toMatch(/désinscription en un clic/i);
		for (const cookies of text("cookies")) {
			expect(cookies).toContain("mentazia_currency");
			expect(cookies).toContain("mentazia_locale");
			expect(cookies).toContain("tz");
			expect(cookies).toContain("Crisp");
		}
	});

	it("describe how mobile money is paid, without the card's automatic renewal", () => {
		const [termsFr, termsEn] = text("terms");
		for (const page of [termsFr, termsEn]) {
			for (const provider of ACTIVATABLE_PROVIDERS) expect(page).toContain(MOBILE_MONEY_PROVIDER_LABELS[provider]);
		}
		expect(termsFr).toContain("sans renouvellement automatique");
		expect(termsEn).toContain("does not renew automatically");
		expect(termsFr).toContain(`${PREPAID_GRACE_DAYS} jours`);
		expect(termsEn).toContain(`${PREPAID_GRACE_DAYS} days`);
	});

	it("show the operator's own details only once they are configured, never placeholders", () => {
		const [bareFr] = text("legal-notice");
		expect(bareFr).toContain("Optimium Nexus, LLC");
		expect(bareFr).not.toMatch(/Directeur de la publication|Hébergeur|Représentant/);
		const env = {
			LEGAL_PUBLICATION_DIRECTOR: "Jeanne Exemple",
			LEGAL_HOST_NAME: "Hébergeur Exemple SAS",
			LEGAL_HOST_ADDRESS: "1 rue de l’Exemple, 75000 Paris",
			LEGAL_HOST_PHONE: "+33 1 00 00 00 00",
			LEGAL_EU_REPRESENTATIVE: "Représentant Exemple, Bruxelles",
			LEGAL_POSTAL_ADDRESS: "  ",
		};
		const [fr, en] = text("legal-notice", env);
		expect(fr).toContain("Directeur de la publication : Jeanne Exemple");
		expect(fr).toContain("Téléphone : +33 1 00 00 00 00");
		expect(en).toContain("Representative in the European Union");
		expect(fr).not.toContain("Adresse postale");
		expect(text("privacy", env)[0]).toContain("Représentant Exemple, Bruxelles");
		expect(text("subprocessors", env)[0]).toContain("Hébergeur Exemple SAS");
		expect(LEGAL_CONTENT["legal-notice"]).toBeDefined();
	});

	it("give each language its own address, linked by hreflang, and keep negotiated answers apart in caches", () => {
		const head = legalPageHead("privacy", "en");
		expect(head.links).toContainEqual({ rel: "canonical", href: "https://app.mentazia.com/legal/privacy?lang=en" });
		expect(head.links).toContainEqual({
			rel: "alternate",
			hrefLang: "fr",
			href: "https://app.mentazia.com/legal/privacy",
		});
		expect(head.links).toContainEqual({
			rel: "alternate",
			hrefLang: "x-default",
			href: "https://app.mentazia.com/legal/privacy",
		});
		expect(legalPageHeaders("en")).toEqual({ "Content-Language": "en", Vary: "Accept-Language, Cookie" });
		const request = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });
		expect(
			requestLocale(request("https://app.mentazia.com/legal/privacy?lang=en", { cookie: "mentazia_locale=fr" }), false),
		).toBe("en");
		expect(
			requestLocale(request("https://app.mentazia.com/legal/privacy?lang=fr", { "accept-language": "en" }), false),
		).toBe("fr");
		expect(requestLocale(request("https://app.mentazia.com/app?lang=en"), false)).toBe("fr");
		const sitemap = appSitemap("https://app.mentazia.com");
		expect(sitemap).toContain("<loc>https://app.mentazia.com/legal/terms</loc>");
		expect(sitemap).toContain("<loc>https://app.mentazia.com/legal/terms?lang=en</loc>");
	});

	it("date each legal page in the sitemap by its own last change, with its other language linked", () => {
		const sitemap = appSitemap("https://app.mentazia.com");
		const entry =
			sitemap.match(/<url><loc>https:\/\/app\.mentazia\.com\/legal\/privacy<\/loc>[\s\S]*?<\/url>/)?.[0] ?? "";
		expect(entry).toContain(`<lastmod>${LEGAL_CONTENT.privacy?.updated}</lastmod>`);
		expect(entry).toContain('hreflang="en" href="https://app.mentazia.com/legal/privacy?lang=en"');
	});
});
