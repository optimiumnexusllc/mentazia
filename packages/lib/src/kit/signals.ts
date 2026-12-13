/**
 * Everything the kit knows about a brand, read from Mentazia's data and the
 * brand's own site. Recommendations and assets are pure functions of it, so the
 * same signals always give the same plan, and tests need no database.
 */

export type KitLocale = "fr" | "en";

export type BusinessType = "local" | "ecommerce" | "saas" | "services";

export type PageKind =
	| "home"
	| "about"
	| "pricing"
	| "contact"
	| "faq"
	| "blog"
	| "article"
	| "product"
	| "service"
	| "comparison"
	| "glossary"
	| "press"
	| "legal"
	| "other";

export interface PageScan {
	url: string;
	kind: PageKind;
	status: number;
	title: string;
	metaDescription: string;
	/** The first paragraph of visible text, for meta descriptions drawn from the page itself. */
	lead: string;
	h1: string[];
	headings: string[];
	words: number;
	lang: string;
	jsonLdTypes: string[];
	hasDateModified: boolean;
	hasAuthor: boolean;
	tables: number;
	/** Figures such as "42 %" or "1 200 clients" in the text. */
	statistics: number;
	/** Links to other sites, a proxy for sourced claims. */
	outboundLinks: number;
	quotations: number;
	/** Headings ending in "?", the shape of an FAQ. */
	questionHeadings: number;
	imagesWithoutAlt: number;
	hasOpenGraph: boolean;
	phones: string[];
	/** Links to social networks and profiles (sameAs candidates). */
	profileLinks: string[];
}

export interface SiteScan {
	origin: string;
	sitemapUrls: string[];
	pages: PageScan[];
}

export interface AuditSignal {
	id: string;
	status: "pass" | "warn" | "fail";
	details: Record<string, string | number | boolean | string[]>;
}

export interface FactSignal {
	category: string;
	label: string;
	value: string;
	evidence: string;
}

export interface PromptSignal {
	promptId: string;
	value: string;
	runs: number;
	brandRuns: number;
	competitorRuns: number;
	competitors: { name: string; runs: number }[];
}

export interface CitedSourceSignal {
	url: string;
	domain: string;
	title: string | null;
	citations: number;
	verdict: "link" | "mention" | "absent" | "unreachable";
	competitors: string[];
}

export interface AccuracyErrorSignal {
	factLabel: string;
	stated: string;
	expected: string;
	occurrences: number;
	sources: { domain: string; count: number }[];
}

/** What only the customer can tell: the kit asks for it rather than guessing. */
export interface KitProfile {
	businessType?: BusinessType;
	gbpUrl?: string;
	reviewCount?: number;
	ratingValue?: number;
	wikidataId?: string;
	wikipediaUrl?: string;
	socialProfiles?: string[];
	productFeedUrl?: string;
	/** Directories where the brand already has a listing. */
	listedOn?: string[];
	city?: string;
}

export interface KitSignals {
	brand: {
		name: string;
		website: string;
		domains: string[];
		aliases: string[];
		country: string;
		countryName: string;
		/** Fixed wording of the kit: French for a French-speaking market, English for any other. */
		language: KitLocale;
		/** The market's own language (ISO 639-1), for content and markup. */
		marketLanguage?: string;
	};
	profile: KitProfile;
	facts: FactSignal[];
	competitors: { name: string; domains: string[] }[];
	prompts: PromptSignal[];
	fanout: { query: string; runs: number; promptIds: string[] }[];
	/** Search Console and Bing queries, with impressions. */
	searchQueries: { query: string; impressions: number; position: number }[];
	audit: AuditSignal[] | null;
	site: SiteScan | null;
	citedDomains: { domain: string; count: number }[];
	citedSources: CitedSourceSignal[];
	ownCitedPages: { url: string; citations: number }[];
	accuracyErrors: AccuracyErrorSignal[];
	unindexedPages: string[];
	linkGap: { domain: string; competitors: string[] }[];
	connections: { searchConsole: boolean; bing: boolean; indexNow: boolean; aiTraffic: boolean };
	/** Null when Wikidata could not be asked; false when it has no entity for the brand's site. */
	wikidata: { id: string; label: string } | false | null;
}

export function fact(signals: Pick<KitSignals, "facts">, category: string): FactSignal | undefined {
	return signals.facts.find((item) => item.category === category && item.value.trim() !== "");
}

export function factsOf(signals: Pick<KitSignals, "facts">, category: string): FactSignal[] {
	return signals.facts.filter((item) => item.category === category && item.value.trim() !== "");
}

const LOCAL_CATEGORIES = ["address", "hours", "phone"];
const LOCAL_FACTS_MIN = 2;
const SINGLE_PRODUCT = 1;

/** The customer's choice, else what the facts suggest: an address or hours make a local business. */
export function businessType(signals: Pick<KitSignals, "facts" | "profile">): BusinessType {
	if (signals.profile.businessType) return signals.profile.businessType;
	if (LOCAL_CATEGORIES.filter((category) => fact(signals, category)).length >= LOCAL_FACTS_MIN) return "local";
	if (factsOf(signals, "price").length > 0 && factsOf(signals, "product").length > SINGLE_PRODUCT) return "ecommerce";
	return "services";
}

export function pagesOf(signals: Pick<KitSignals, "site">, ...kinds: PageKind[]): PageScan[] {
	return (signals.site?.pages ?? []).filter((page) => kinds.includes(page.kind));
}

export function hasPage(signals: Pick<KitSignals, "site">, kind: PageKind): boolean {
	if (pagesOf(signals, kind).length > 0) return true;
	return (signals.site?.sitemapUrls ?? []).some((url) => classifyUrl(url) === kind);
}

export function hasJsonLd(signals: Pick<KitSignals, "site">, ...types: string[]): boolean {
	return (signals.site?.pages ?? []).some((page) => page.jsonLdTypes.some((type) => types.includes(type)));
}

export function auditCheck(signals: Pick<KitSignals, "audit">, id: string): AuditSignal | undefined {
	return signals.audit?.find((check) => check.id === id);
}

const SLUG_WORDS: [PageKind, string[]][] = [
	["pricing", ["tarif", "tarifs", "prix", "pricing", "prices", "plans", "abonnement", "abonnements", "offres"]],
	["about", ["a-propos", "apropos", "qui-sommes-nous", "about", "about-us", "notre-histoire", "entreprise", "company"]],
	["contact", ["contact", "contactez-nous", "nous-contacter", "contact-us"]],
	["faq", ["faq", "questions-frequentes", "aide", "help"]],
	["glossary", ["glossaire", "glossary", "lexique", "definition", "definitions"]],
	["comparison", ["vs", "versus", "comparatif", "comparaison", "alternative", "alternatives", "compare"]],
	["press", ["presse", "press", "media", "kit-media", "newsroom"]],
	["legal", ["mentions-legales", "cgv", "cgu", "legal", "privacy", "confidentialite", "cookies"]],
	["product", ["produit", "produits", "product", "products", "shop", "boutique"]],
	["service", ["service", "services", "prestation", "prestations", "solution", "solutions"]],
	["blog", ["blog", "actualites", "actus", "news", "article", "articles", "ressources", "guide", "guides"]],
];

const SINGLE_SEGMENT = 1;

/** A path's segments, and the words inside each ("/x-vs-y.html" → "x-vs-y", "x", "vs", "y"). */
function pathTokens(path: string): Set<string> {
	const segments = path.split("/").filter(Boolean);
	const tokens = segments.flatMap((segment) => {
		const bare = segment.split(".")[0] ?? segment;
		return [bare, ...bare.split("-"), ...bare.split("_")];
	});
	return new Set(tokens);
}

/** What a page is, from its address: "/tarifs" is pricing, "/blog/x" an article. */
export function classifyUrl(url: string): PageKind {
	let path: string;
	try {
		path = new URL(url).pathname.toLowerCase();
	} catch {
		return "other";
	}
	if (path === "/" || path === "") return "home";
	const tokens = pathTokens(path);
	const match = SLUG_WORDS.find(([, slugs]) => slugs.some((slug) => tokens.has(slug)));
	if (!match) return "other";
	const segments = path.split("/").filter(Boolean).length;
	return match[0] === "blog" && segments > SINGLE_SEGMENT ? "article" : match[0];
}

const PERCENT = 100;
export const MIN_RUNS = 2;
/** The brand is absent below this share of a prompt's answers, a competitor present from it. */
export const ABSENT_RATE = 0.25;
export const PRESENT_RATE = 0.25;

/** Prompts where answers name a competitor and (almost) never the brand. */
export function gapPrompts(signals: Pick<KitSignals, "prompts">): PromptSignal[] {
	return signals.prompts
		.filter(
			(row) =>
				row.runs >= MIN_RUNS &&
				row.brandRuns / row.runs <= ABSENT_RATE &&
				row.competitorRuns / row.runs >= PRESENT_RATE,
		)
		.sort((a, b) => b.competitorRuns / b.runs - a.competitorRuns / a.runs);
}

/** Prompts with enough answers, and of those, how many show competitors but not the brand. */
export function gapShare(signals: Pick<KitSignals, "prompts">): { gaps: number; contested: number; percent: number } {
	const measured = signals.prompts.filter((row) => row.runs >= MIN_RUNS);
	const contested = measured.filter((row) => row.competitorRuns / row.runs >= PRESENT_RATE).length;
	const gaps = gapPrompts(signals).length;
	return { gaps, contested, percent: contested === 0 ? 0 : Math.round((gaps / contested) * PERCENT) };
}

const WWW = "www.";

export function domainOf(url: string): string {
	try {
		const host = new URL(url.includes("://") ? url : `https://${url}`).hostname.toLowerCase();
		return host.startsWith(WWW) ? host.slice(WWW.length) : host;
	} catch {
		return url.toLowerCase();
	}
}

export function onDomains(url: string, domains: readonly string[]): boolean {
	const host = domainOf(url);
	return domains.some((domain) => {
		const bare = domainOf(domain);
		return host === bare || host.endsWith(`.${bare}`);
	});
}
