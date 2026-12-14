/**
 * Mentazia's official facts, for the press page, llms.txt and the public facts
 * file. Every figure is read from the code that bills and runs the product
 * (plans, currencies, services, engines, markets), so what Mentazia says about
 * itself cannot drift from what it sells. Settings the owner fills in after
 * launch (launch date, press contact, profiles) come from the environment.
 */

import { BRAND } from "@workspace/config/brand";
import { type Currency, formatMoney, planPrice } from "@workspace/config/currency";
import { SERVICE_OFFERS } from "@workspace/config/geo-services";
import { getModelMeta } from "@workspace/config/models";
import { CLOUD_PLATFORMS, PLAN_KEYS, PLANS, type PlanKey } from "@workspace/config/plans";
import type { Locale } from "@workspace/i18n";
import { MARKET_LANGUAGES, MARKETS } from "@workspace/lib/markets";
import { APP_URL, absolute, type Localized, PAGES, SITE_URL } from "../paths";

export interface BrandSettings {
	/** ISO date (YYYY-MM-DD) of the public launch, once the owner sets it. */
	readonly launchDate: string | null;
	readonly pressEmail: string;
	/** Official profiles (LinkedIn, X, Crunchbase…), https only. */
	readonly sameAs: readonly string[];
}

// A calendar date: "2026-12-15"; rejects "15/12/2026", "2026-13-01".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B4%7D-(0%5B1-9%5D%7C1%5B0-2%5D)-(0%5B1-9%5D%7C%5B12%5D%5Cd%7C3%5B01%5D)%24&flags=gm&testString=2026-12-15%0A15%2F12%2F2026%0A2026-13-01
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// A plain mailbox: "presse@mentazia.com"; rejects "a b@c.d", "nobody".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5E%5Cs%40%3C%3E%22%5D%2B%40%5B%5E%5Cs%40%3C%3E%22%5D%2B%5C.%5Ba-z%5D%7B2%2C%7D%24&flags=gim&testString=presse%40mentazia.com%0Aa%20b%40c.d%0Anobody
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;
// Separators between profile URLs, commas or whitespace: "a, b\nc" → "a", "b", "c"; "ab" is one.
// https://regex101.com/?flavor=javascript&regex=%5B%5Cs%2C%5D%2B&flags=g&testString=a%2C%20b%0Ac%0Aab
const LIST_SEPARATOR = /[\s,]+/;
const ANNUAL_MONTHS_BILLED = 10;

function httpsUrl(value: string): string | null {
	try {
		const url = new URL(value);
		return url.protocol === "https:" ? url.toString() : null;
	} catch {
		return null;
	}
}

/** Invalid values are ignored rather than shown: a wrong date or address in a press kit is worse than none. */
export function brandSettingsFromEnv(env: Record<string, string | undefined> = process.env): BrandSettings {
	const launch = env.MENTAZIA_LAUNCH_DATE?.trim() ?? "";
	const press = env.PRESS_CONTACT_EMAIL?.trim() ?? "";
	const sameAs = (env.BRAND_SAME_AS ?? "")
		.split(LIST_SEPARATOR)
		.map((value) => httpsUrl(value.trim()))
		.filter((value): value is string => value !== null);
	return {
		launchDate: ISO_DATE.test(launch) && !Number.isNaN(Date.parse(launch)) ? launch : null,
		pressEmail: EMAIL.test(press) ? press : BRAND.supportEmail,
		sameAs: [...new Set(sameAs)],
	};
}

export function formatLaunchDate(date: string, locale: Locale): string {
	return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", { dateStyle: "long", timeZone: "UTC" }).format(
		new Date(`${date}T00:00:00Z`),
	);
}

/** The engines Mentazia sells tracking on; which ones a customer gets depends on the plan. */
export function trackedEngines(): string[] {
	return Object.keys(CLOUD_PLATFORMS).map((model) => getModelMeta(model).label);
}

const PRICE_CURRENCIES: readonly Currency[] = ["usd", "eur", "xof"];

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function planLine(key: PlanKey, locale: Locale): string {
	const plan = PLANS[key];
	const prices = PRICE_CURRENCIES.map((currency) => formatMoney(planPrice(key, currency).monthly, currency, locale));
	if (locale === "fr") {
		return `${plan.name} : ${prices.join(" / ")} par mois (${plural(plan.maxBrands, "marque", "marques")}, ${plan.maxPrompts} questions suivies)`;
	}
	return `${plan.name}: ${prices.join(" / ")} a month (${plural(plan.maxBrands, "brand", "brands")}, ${plan.maxPrompts} tracked questions)`;
}

/** Paid plans and the free one, in USD, EUR and CFA francs, as the pricing page and Stripe charge them. */
export function planLines(locale: Locale): string[] {
	const free = PLANS.free;
	const freeLine =
		locale === "fr"
			? `${free.name} : gratuit, sans carte (${free.maxBrands} marque, ${free.maxPrompts} questions, ChatGPT, un relevé par semaine)`
			: `${free.name}: free, no card (${free.maxBrands} brand, ${free.maxPrompts} questions, ChatGPT, one reading a week)`;
	return [freeLine, ...PLAN_KEYS.map((key) => planLine(key, locale))];
}

/** Every paid plan bills ten months for an annual subscription; said only while the catalog keeps it true. */
export function annualIsTenMonths(): boolean {
	return PLAN_KEYS.every((key) => PLANS[key].annualPriceUsd === PLANS[key].monthlyPriceUsd * ANNUAL_MONTHS_BILLED);
}

const SERVICE_WORDS = {
	fr: {
		quote: "sur devis",
		perMonth: " par mois",
		colon: " : ",
		commitment: (months: number) => `engagement ${months} mois`,
	},
	en: {
		quote: "on quote",
		perMonth: " a month",
		colon: ": ",
		commitment: (months: number) => `${months}-month commitment`,
	},
} as const;

export function serviceLines(locale: Locale): string[] {
	const words = SERVICE_WORDS[locale];
	return SERVICE_OFFERS.map((offer) => {
		const monthly = offer.monthly;
		const price = monthly
			? `${PRICE_CURRENCIES.map((currency) => formatMoney(monthly[currency], currency, locale)).join(" / ")}${words.perMonth}`
			: words.quote;
		return `${offer.name[locale]}${words.colon}${price} (${words.commitment(offer.commitmentMonths)})`;
	});
}

export interface Fact {
	readonly id: string;
	readonly label: Localized;
	/** One line, or several for a list. */
	readonly value: Localized | { fr: string[]; en: string[] };
	readonly href?: string;
}

export const LOGOS = [
	{ path: "/icons/mentazia-icon.svg", label: { fr: "Icône, SVG (vectoriel)", en: "Icon, SVG (vector)" } },
	{ path: "/icons/mentazia-icon-512.png", label: { fr: "Icône, PNG 512 × 512", en: "Icon, PNG 512 × 512" } },
	{ path: "/icons/mentazia-icon-192.png", label: { fr: "Icône, PNG 192 × 192", en: "Icon, PNG 192 × 192" } },
	{
		path: "/icons/mentazia-icon-maskable.svg",
		label: { fr: "Icône sur fond plein, SVG", en: "Icon on solid background, SVG" },
	},
] as const;

export const PRESS_TITLE: Localized = { fr: "Mentazia en bref : espace presse", en: "Mentazia at a Glance: Press Kit" };

export const PRESS_INTRO: Localized = {
	fr: "Les faits officiels sur Mentazia, à citer tels quels : ce que fait la plateforme, qui l’édite, ses marchés, ses offres et ses prix. Les prix sont lus dans le catalogue qui sert à la facturation ; cette page change dès qu’ils changent.",
	en: "The official facts about Mentazia, ready to quote: what the platform does, who publishes it, its markets, plans and prices. Prices are read from the catalog used for billing; this page changes as soon as they do.",
};

export const BOILERPLATE: Localized = {
	fr: `Mentazia (${BRAND.siteUrl.replace("https://", "")}) est une plateforme de GEO qui mesure chaque jour la place d’une marque dans les réponses de ChatGPT, Gemini, Google AI, Claude, Perplexity et d’autres IA, face à ses concurrents, et lui donne un plan d’action pour être recommandée. Conçue en français et en anglais, d’abord pour l’Afrique francophone et l’Europe, elle est éditée par ${BRAND.legalEntity}.`,
	en: `Mentazia (${BRAND.siteUrl.replace("https://", "")}) is a GEO platform that measures every day where a brand stands in the answers of ChatGPT, Gemini, Google AI, Claude, Perplexity and other AI engines, versus its competitors, and gives it an action plan to get recommended. Built in French and English, first for French-speaking Africa and Europe, it is published by ${BRAND.legalEntity}.`,
};

export const WHAT_IT_DOES: Localized = {
	fr: "Mentazia est une plateforme SaaS de GEO (Generative Engine Optimization). Elle mesure chaque jour si les assistants d’IA (ChatGPT, Gemini, Google AI Overviews et AI Mode, Claude, Perplexity…) citent et recommandent une marque face à ses concurrents, montre les sources qu’ils utilisent, et propose un plan d’action pour être cité davantage.",
	en: "Mentazia is a GEO (Generative Engine Optimization) SaaS platform. It measures every day whether AI assistants (ChatGPT, Gemini, Google AI Overviews and AI Mode, Claude, Perplexity…) mention and recommend a brand versus its competitors, shows the sources they rely on, and gives an action plan to get cited more.",
};

export const MARKETS_TEXT: Localized = {
	fr: "Afrique francophone d’abord (Côte d’Ivoire, Sénégal, Cameroun…), puis France, Belgique, Suisse, Québec, Maghreb et international.",
	en: "French-speaking Africa first (Côte d’Ivoire, Senegal, Cameroon…), then France, Belgium, Switzerland, Quebec, the Maghreb and worldwide.",
};

export const NOT_CLAIMED: Localized = {
	fr: "Mentazia ne garantit aucune place dans les réponses des IA : les recommandations des IA ne s’achètent pas, elles se gagnent avec un site lisible, des contenus utiles et une bonne réputation.",
	en: "Mentazia does not guarantee any place in AI answers: AI recommendations can’t be bought, they are earned with a readable site, useful content and a good reputation.",
};

const both = (fr: string, en: string): Localized => ({ fr, en });

function launchFact(settings: BrandSettings): Fact[] {
	if (!settings.launchDate) return [];
	return [
		{
			id: "launch",
			label: both("Lancement public", "Public launch"),
			value: both(formatLaunchDate(settings.launchDate, "fr"), formatLaunchDate(settings.launchDate, "en")),
		},
	];
}

/** The facts, in the order a journalist or an assistant needs them. */
export function officialFacts(settings: BrandSettings): Fact[] {
	return [
		{ id: "name", label: both("Nom", "Name"), value: both(BRAND.name, BRAND.name) },
		{ id: "what", label: both("Ce que fait Mentazia", "What Mentazia does"), value: WHAT_IT_DOES },
		{
			id: "publisher",
			label: both("Éditeur", "Publisher"),
			value: both(
				`${BRAND.legalEntity}, société à responsabilité limitée de l’État du Delaware (États-Unis)`,
				`${BRAND.legalEntity}, a Delaware (United States) limited liability company`,
			),
		},
		...launchFact(settings),
		{ id: "website", label: both("Site", "Website"), value: both(SITE_URL, SITE_URL), href: SITE_URL },
		{ id: "app", label: both("Application", "App"), value: both(APP_URL, APP_URL), href: APP_URL },
		{
			id: "engines",
			label: both("IA suivies (selon l’offre)", "AI engines tracked (by plan)"),
			value: both(trackedEngines().join(", "), trackedEngines().join(", ")),
		},
		{ id: "markets", label: both("Marchés", "Markets"), value: MARKETS_TEXT },
		{
			id: "coverage",
			label: both("Mesure localisée", "Localized measurement"),
			value: both(
				`${MARKETS.length} pays et ${MARKET_LANGUAGES.length} langues pour poser les questions aux IA`,
				`${MARKETS.length} countries and ${MARKET_LANGUAGES.length} languages to ask AI the questions in`,
			),
		},
		{
			id: "languages",
			label: both("Langues de l’interface", "Interface languages"),
			value: both("Français et anglais", "French and English"),
		},
		{
			id: "plans",
			label: both("Offres et prix (hors taxes)", "Plans and prices (excluding tax)"),
			value: { fr: planLines("fr"), en: planLines("en") },
			href: absolute(PAGES.pricing.fr),
		},
		...(annualIsTenMonths()
			? [
					{
						id: "annual",
						label: both("Paiement annuel", "Annual billing"),
						value: both("10 mois payés pour 12", "12 months for the price of 10"),
					},
				]
			: []),
		{
			id: "services",
			label: both("Accompagnement GEO (en plus de l’abonnement)", "GEO services (on top of the subscription)"),
			value: { fr: serviceLines("fr"), en: serviceLines("en") },
			href: absolute(PAGES.services.fr),
		},
		{
			id: "free-tools",
			label: both("Outils gratuits, sans compte", "Free tools, no account"),
			value: both(
				`Test IA (${absolute(PAGES.aiCheck.fr)}) et audit GEO du site (${absolute(PAGES.audit.fr)})`,
				`AI check (${absolute(PAGES.aiCheck.en)}) and GEO site audit (${absolute(PAGES.audit.en)})`,
			),
		},
		{
			id: "not-claimed",
			label: both("Ce que Mentazia ne promet pas", "What Mentazia does not promise"),
			value: NOT_CLAIMED,
		},
		{
			id: "press",
			label: both("Contact presse", "Press contact"),
			value: both(settings.pressEmail, settings.pressEmail),
			href: `mailto:${settings.pressEmail}`,
		},
	];
}

export function factText(fact: Fact, locale: Locale): string {
	const value = fact.value[locale];
	return Array.isArray(value) ? value.join(" ; ") : value;
}

/** The facts as JSON-LD (schema.org Organization), for /brand-facts.json. */
export function brandFactsJson(settings: BrandSettings): object {
	return {
		"@context": "https://schema.org",
		"@type": "Organization",
		"@id": `${SITE_URL}/#organization`,
		name: BRAND.name,
		legalName: BRAND.legalEntity,
		url: SITE_URL,
		logo: absolute(LOGOS[1].path),
		email: settings.pressEmail,
		description: WHAT_IT_DOES.en,
		...(settings.sameAs.length ? { sameAs: settings.sameAs } : {}),
		knowsLanguage: ["fr", "en"],
		subjectOf: [absolute(PAGES.press.fr), absolute(PAGES.press.en)],
		owns: {
			"@type": "SoftwareApplication",
			name: BRAND.name,
			url: APP_URL,
			applicationCategory: "BusinessApplication",
			applicationSubCategory: "Generative Engine Optimization",
			operatingSystem: "Web",
			inLanguage: ["fr", "en"],
			...(settings.launchDate ? { datePublished: settings.launchDate } : {}),
		},
		additionalProperty: officialFacts(settings).map((fact) => ({
			"@type": "PropertyValue",
			propertyID: fact.id,
			name: fact.label.en,
			value: factText(fact, "en"),
			...(fact.href ? { url: fact.href } : {}),
		})),
	};
}
