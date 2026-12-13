/**
 * schema.org JSON-LD built only from the brand's reference facts and what its
 * own pages show. A property the facts don't give is left out (and listed as
 * "to complete"), never filled with a guess: structured data that contradicts
 * the page is worse than none.
 */

import { type FactSignal, fact, factsOf, type KitLocale, type KitSignals, type PageScan } from "./signals";

export type JsonLd = Record<string, unknown>;

const CONTEXT = "https://schema.org";
const CONTEXTS = new Set([CONTEXT, "http://schema.org", "https://schema.org/", "http://schema.org/"]);

export interface Built {
	json: JsonLd;
	/** Properties worth adding that the facts don't give. */
	missing: string[];
}

type BrandSignals = Pick<KitSignals, "brand" | "facts" | "profile" | "site" | "wikidata">;

function origin(signals: Pick<KitSignals, "brand">): string {
	try {
		return new URL(signals.brand.website).origin;
	} catch {
		return signals.brand.website;
	}
}

export function organizationId(signals: Pick<KitSignals, "brand">): string {
	return `${origin(signals)}/#organization`;
}

function postalAddress(signals: Pick<KitSignals, "facts" | "brand" | "profile">): JsonLd | null {
	const address = fact(signals, "address") ?? fact(signals, "headquarters");
	if (!address) return null;
	return {
		"@type": "PostalAddress",
		streetAddress: address.value,
		...(signals.profile.city ? { addressLocality: signals.profile.city } : {}),
		...(signals.brand.country ? { addressCountry: signals.brand.country } : {}),
	};
}

/** Profiles the brand owns: found on its pages, declared by the customer, or its Wikidata entity. */
export function sameAsLinks(signals: Pick<KitSignals, "site" | "profile" | "wikidata">): string[] {
	const found = (signals.site?.pages ?? []).flatMap((page) => page.profileLinks);
	const declared = [...(signals.profile.socialProfiles ?? []), signals.profile.wikipediaUrl ?? ""];
	const wikidataId = signals.profile.wikidataId || (signals.wikidata ? signals.wikidata.id : "");
	const wikidata = wikidataId ? [`https://www.wikidata.org/wiki/${wikidataId}`] : [];
	return [...new Set([...declared, ...found, ...wikidata].map((link) => link.trim()).filter(Boolean))];
}

export function buildOrganization(signals: BrandSignals, description = ""): Built {
	const legal = fact(signals, "legal-name");
	const founded = fact(signals, "founded");
	const phone = fact(signals, "phone");
	const address = postalAddress(signals);
	const sameAs = sameAsLinks(signals);
	const areas = factsOf(signals, "service-area").map((item) => item.value);
	const json: JsonLd = {
		"@context": CONTEXT,
		"@type": "Organization",
		"@id": organizationId(signals),
		name: signals.brand.name,
		url: `${origin(signals)}/`,
		...(signals.brand.aliases.length ? { alternateName: signals.brand.aliases } : {}),
		...(legal ? { legalName: legal.value } : {}),
		...(description.trim() ? { description: description.trim() } : {}),
		...(founded ? { foundingDate: founded.value } : {}),
		...(phone ? { telephone: phone.value } : {}),
		...(address ? { address } : {}),
		...(areas.length ? { areaServed: areas } : {}),
		...(sameAs.length ? { sameAs } : {}),
	};
	const missing = [
		"logo",
		...(legal ? [] : ["legalName"]),
		...(founded ? [] : ["foundingDate"]),
		...(phone ? [] : ["telephone"]),
		...(address ? [] : ["address"]),
		...(sameAs.length ? [] : ["sameAs"]),
	];
	return { json, missing };
}

export function buildWebSite(signals: Pick<KitSignals, "brand">): Built {
	return {
		json: {
			"@context": CONTEXT,
			"@type": "WebSite",
			"@id": `${origin(signals)}/#website`,
			name: signals.brand.name,
			url: `${origin(signals)}/`,
			inLanguage: signals.brand.marketLanguage ?? signals.brand.language,
			publisher: { "@id": organizationId(signals) },
		},
		missing: [],
	};
}

export function buildLocalBusiness(signals: BrandSignals): Built | null {
	const address = postalAddress(signals);
	if (!address) return null;
	const phone = fact(signals, "phone");
	const hours = fact(signals, "hours");
	const areas = factsOf(signals, "service-area").map((item) => item.value);
	const sameAs = sameAsLinks(signals);
	return {
		json: {
			"@context": CONTEXT,
			"@type": "LocalBusiness",
			"@id": `${origin(signals)}/#localbusiness`,
			name: signals.brand.name,
			url: `${origin(signals)}/`,
			address,
			...(phone ? { telephone: phone.value } : {}),
			...(areas.length ? { areaServed: areas } : {}),
			...(sameAs.length ? { sameAs } : {}),
			parentOrganization: { "@id": organizationId(signals) },
		},
		// Opening hours need schema.org's "Mo-Fr 08:00-18:00" form: the customer's wording is listed, not converted.
		missing: [
			"geo",
			"image",
			...(phone ? [] : ["telephone"]),
			hours ? `openingHours (${hours.value})` : "openingHours",
		],
	};
}

const CURRENCIES: [string, string][] = [
	["fcfa", "XOF"],
	["cfa", "XOF"],
	["xof", "XOF"],
	["xaf", "XAF"],
	["€", "EUR"],
	["eur", "EUR"],
	["$", "USD"],
	["usd", "USD"],
	["mad", "MAD"],
	["dh", "MAD"],
	["gnf", "GNF"],
];

const DIGITS = "0123456789";
const SEPARATORS = "   .";
const DECIMAL = ",";

/** "25 000 FCFA" → 25000 XOF; anything less plain ("dès 25 000", "sur devis") gives null. */
export function parsePrice(value: string): { price: string; currency: string } | null {
	const lower = value.toLowerCase().trim();
	const currency = CURRENCIES.find(([mark]) => lower.includes(mark));
	if (!currency) return null;
	const rest = lower.replace(currency[0], "").trim();
	const allowed = [...rest].every((char) => DIGITS.includes(char) || SEPARATORS.includes(char) || char === DECIMAL);
	if (!allowed) return null;
	const digits = [...rest].filter((char) => DIGITS.includes(char) || char === DECIMAL).join("");
	if (!digits || digits.startsWith(DECIMAL)) return null;
	return { price: digits.replace(DECIMAL, "."), currency: currency[1] };
}

function priceFor(signals: Pick<KitSignals, "facts">, product: FactSignal): FactSignal | undefined {
	const name = product.value.toLowerCase();
	return factsOf(signals, "price").find(
		(price) => price.label.toLowerCase().includes(name) || name.includes(price.label.toLowerCase()),
	);
}

export function buildProducts(signals: BrandSignals): Built[] {
	return factsOf(signals, "product").map((product) => {
		const price = priceFor(signals, product);
		const parsed = price ? parsePrice(price.value) : null;
		return {
			json: {
				"@context": CONTEXT,
				"@type": "Product",
				name: product.value,
				brand: { "@type": "Brand", name: signals.brand.name },
				...(parsed
					? {
							offers: {
								"@type": "Offer",
								price: parsed.price,
								priceCurrency: parsed.currency,
								...(product.evidence.startsWith("http") ? { url: product.evidence } : {}),
							},
						}
					: {}),
			},
			missing: ["image", "description", ...(parsed ? [] : ["offers.price"])],
		};
	});
}

export function buildServices(signals: BrandSignals): Built[] {
	const areas = factsOf(signals, "service-area").map((item) => item.value);
	return factsOf(signals, "product").map((service) => ({
		json: {
			"@context": CONTEXT,
			"@type": "Service",
			name: service.value,
			provider: { "@id": organizationId(signals) },
			...(areas.length ? { areaServed: areas } : {}),
		},
		missing: ["description", "serviceType"],
	}));
}

export function buildFaqPage(items: readonly { question: string; answer: string }[], url?: string): Built {
	return {
		json: {
			"@context": CONTEXT,
			"@type": "FAQPage",
			...(url ? { url } : {}),
			mainEntity: items.map((item) => ({
				"@type": "Question",
				name: item.question,
				acceptedAnswer: { "@type": "Answer", text: item.answer },
			})),
		},
		missing: [],
	};
}

const ORDERED_MARK = ". ";
const MIN_STEPS = 2;

/** The numbered list of a Markdown guide ("1. Open…") as HowTo steps; null without at least two. */
export function buildHowTo(name: string, markdown: string): Built | null {
	const steps = markdown
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => {
			const mark = line.indexOf(ORDERED_MARK);
			return mark > 0 && [...line.slice(0, mark)].every((char) => DIGITS.includes(char));
		})
		.map((line) => line.slice(line.indexOf(ORDERED_MARK) + ORDERED_MARK.length).trim())
		.filter(Boolean);
	if (steps.length < MIN_STEPS) return null;
	return {
		json: {
			"@context": CONTEXT,
			"@type": "HowTo",
			name,
			step: steps.map((text, index) => ({ "@type": "HowToStep", position: index + 1, text })),
		},
		missing: ["image", "totalTime"],
	};
}

export function buildArticle(signals: Pick<KitSignals, "brand">, page: PageScan): Built {
	const headline = page.h1[0] ?? page.title;
	return {
		json: {
			"@context": CONTEXT,
			"@type": "Article",
			headline,
			url: page.url,
			mainEntityOfPage: page.url,
			inLanguage: page.lang || signals.brand.marketLanguage || signals.brand.language,
			publisher: { "@id": organizationId(signals) },
		},
		missing: ["author", "datePublished", "dateModified", "image"],
	};
}

const HOME_POSITION = 1;

export function buildBreadcrumb(signals: Pick<KitSignals, "brand">, page: PageScan, locale: KitLocale): Built {
	const home = locale === "en" ? "Home" : "Accueil";
	const name = page.h1[0] ?? page.title;
	return {
		json: {
			"@context": CONTEXT,
			"@type": "BreadcrumbList",
			itemListElement: [
				{ "@type": "ListItem", position: HOME_POSITION, name: home, item: `${origin(signals)}/` },
				{ "@type": "ListItem", position: HOME_POSITION + 1, name, item: page.url },
			],
		},
		missing: [],
	};
}

const NAME_SEPARATORS = [",", " - ", " – ", "("];

/** "Awa Koné, directrice générale" → "Awa Koné". */
function personName(value: string): string {
	const cut = NAME_SEPARATORS.map((separator) => value.indexOf(separator))
		.filter((index) => index > 0)
		.sort((a, b) => a - b)[0];
	return (cut === undefined ? value : value.slice(0, cut)).trim();
}

export function buildPeople(signals: BrandSignals): Built[] {
	return factsOf(signals, "executive").map((person) => ({
		json: {
			"@context": CONTEXT,
			"@type": "Person",
			name: personName(person.value),
			jobTitle: person.label,
			worksFor: { "@id": organizationId(signals) },
			...(person.evidence.startsWith("http") ? { sameAs: [person.evidence] } : {}),
		},
		missing: ["image", "description", "sameAs"],
	}));
}

// ── Validation ─────────────────────────────────────────────────────────────

type Rule = (node: JsonLd) => string[];

const LOCAL_BUSINESS_TYPES = ["LocalBusiness", "Store", "Restaurant", "ProfessionalService", "MedicalBusiness"];
const PLACEHOLDERS = ["[à compléter", "[to complete", "[a completer"];

function present(node: JsonLd, key: string): boolean {
	const value = node[key];
	if (value === undefined || value === null) return false;
	if (typeof value === "string") return value.trim() !== "";
	if (Array.isArray(value)) return value.length > 0;
	return true;
}

function requires(...keys: string[]): Rule {
	return (node) =>
		keys.filter((key) => !present(node, key)).map((key) => `${String(node["@type"])}.${key} is required`);
}

function asNodes(value: unknown): JsonLd[] {
	const list = Array.isArray(value) ? value : [value];
	return list.filter((item): item is JsonLd => typeof item === "object" && item !== null);
}

const faqRule: Rule = (node) => {
	const questions = asNodes(node.mainEntity);
	if (!questions.length) return ["FAQPage.mainEntity needs at least one Question"];
	return questions.flatMap((question, index) => {
		const answer = asNodes(question.acceptedAnswer)[0];
		return [
			...(question["@type"] === "Question" ? [] : [`mainEntity[${index}] must be a Question`]),
			...(present(question, "name") ? [] : [`mainEntity[${index}].name is required`]),
			...(answer && answer["@type"] === "Answer" && present(answer, "text")
				? []
				: [`mainEntity[${index}].acceptedAnswer.text is required`]),
		];
	});
};

const breadcrumbRule: Rule = (node) => {
	const items = asNodes(node.itemListElement);
	if (!items.length) return ["BreadcrumbList.itemListElement is required"];
	return items.flatMap((item, index) => [
		...(typeof item.position === "number" ? [] : [`itemListElement[${index}].position must be a number`]),
		...(present(item, "name") ? [] : [`itemListElement[${index}].name is required`]),
		...(index < items.length - 1 && !present(item, "item") ? [`itemListElement[${index}].item is required`] : []),
	]);
};

const howToRule: Rule = (node) => {
	const steps = asNodes(node.step);
	return [
		...requires("name")(node),
		...(steps.length ? [] : ["HowTo.step is required"]),
		...steps.filter((step) => !present(step, "text")).map(() => "HowToStep.text is required"),
	];
};

const offerRule: Rule = (node) => {
	const offers = asNodes(node.offers);
	return offers.flatMap((offer) => requires("price", "priceCurrency")({ ...offer, "@type": "Offer" }));
};

const RULES: Record<string, Rule[]> = {
	Organization: [requires("name", "url")],
	WebSite: [requires("name", "url")],
	LocalBusiness: [requires("name", "address")],
	Product: [requires("name"), offerRule],
	Service: [requires("name")],
	FAQPage: [faqRule],
	HowTo: [howToRule],
	Article: [requires("headline")],
	BreadcrumbList: [breadcrumbRule],
	Person: [requires("name")],
};

export const KNOWN_TYPES = new Set([...Object.keys(RULES), ...LOCAL_BUSINESS_TYPES]);

function strings(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (Array.isArray(value)) return value.flatMap(strings);
	if (value && typeof value === "object") return Object.values(value).flatMap(strings);
	return [];
}

/** Problems that would make the block wrong or useless; empty when it is valid. */
export function validateJsonLd(json: JsonLd): string[] {
	const context = json["@context"];
	const type = json["@type"];
	const typeName = typeof type === "string" ? type : "";
	const rules = RULES[LOCAL_BUSINESS_TYPES.includes(typeName) ? "LocalBusiness" : typeName] ?? [];
	const placeholder = strings(json).some((text) =>
		PLACEHOLDERS.some((mark) => text.toLowerCase().includes(mark.toLowerCase())),
	);
	return [
		...(typeof context === "string" && CONTEXTS.has(context) ? [] : ["@context must be https://schema.org"]),
		...(KNOWN_TYPES.has(typeName) ? [] : [`unknown @type ${String(type)}`]),
		...rules.flatMap((rule) => rule(json)),
		...(placeholder ? ["contains a placeholder: structured data must hold verified values only"] : []),
	];
}
