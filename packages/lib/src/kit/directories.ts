/**
 * Where a brand should be listed: first the sites AI assistants already cite
 * when answering its questions (read from its own data), then well-known
 * directories and media of its country. The fixed lists are a starting point
 * the customer checks; the cited sites are what matters most.
 */

import { domainOf, type KitSignals, onDomains } from "./signals";

export type PlaceKind = "directory" | "review" | "press" | "social" | "map" | "other";

export interface Place {
	domain: string;
	kind: PlaceKind;
	/** Times AI cited it for the brand's questions; null for the fixed lists. */
	citations: number | null;
	why: { fr: string; en: string };
}

const EVERYWHERE: [string, PlaceKind][] = [
	["business.google.com", "map"],
	["bingplaces.com", "map"],
	["businessconnect.apple.com", "map"],
	["facebook.com", "social"],
	["linkedin.com", "social"],
	["trustpilot.com", "review"],
	["wikidata.org", "other"],
];

const FRANCOPHONE_AFRICA: [string, PlaceKind][] = [
	["goafricaonline.com", "directory"],
	["jeuneafrique.com", "press"],
	["agenceecofin.com", "press"],
	["financialafrik.com", "press"],
];

const BY_COUNTRY: Record<string, [string, PlaceKind][]> = {
	CI: [
		["abidjan.net", "directory"],
		["fratmat.info", "press"],
		["linfodrome.com", "press"],
		["koaci.com", "press"],
	],
	SN: [
		["seneweb.com", "press"],
		["dakaractu.com", "press"],
		["lesoleil.sn", "press"],
		["aps.sn", "press"],
	],
	CM: [
		["cameroon-tribune.cm", "press"],
		["journalducameroun.com", "press"],
		["actucameroun.com", "press"],
	],
	MA: [
		["le360.ma", "press"],
		["hespress.com", "press"],
	],
	TN: [["businessnews.com.tn", "press"]],
	FR: [
		["pagesjaunes.fr", "directory"],
		["societe.com", "directory"],
	],
	BE: [["pagesdor.be", "directory"]],
};

const AFRICA_FRANCOPHONE_CODES = new Set([
	"CI",
	"SN",
	"CM",
	"BJ",
	"TG",
	"BF",
	"ML",
	"NE",
	"GN",
	"GA",
	"CG",
	"CD",
	"MG",
]);

const PRESS_HINTS = [
	"news",
	"actu",
	"presse",
	"press",
	"journal",
	"times",
	"post",
	"magazine",
	"info",
	"media",
	"tribune",
];
const REVIEW_HINTS = ["trustpilot", "avis", "review", "yelp", "tripadvisor", "glassdoor", "capterra", "g2."];
const SOCIAL_HINTS = ["reddit", "linkedin", "facebook", "youtube", "quora", "twitter", "x.com", "instagram", "tiktok"];
const MAP_HINTS = ["google.", "maps", "bing.", "apple."];
const DIRECTORY_HINTS = ["annuaire", "pagesjaunes", "directory", "goafrica", "kompass", "europages", "abidjan.net"];

export function placeKind(domain: string): PlaceKind {
	const bare = domain.toLowerCase();
	const has = (hints: readonly string[]) => hints.some((hint) => bare.includes(hint));
	if (has(DIRECTORY_HINTS)) return "directory";
	if (has(REVIEW_HINTS)) return "review";
	if (has(SOCIAL_HINTS)) return "social";
	if (has(MAP_HINTS)) return "map";
	return has(PRESS_HINTS) ? "press" : "other";
}

function fixedPlaces(country: string): [string, PlaceKind][] {
	return [
		...EVERYWHERE,
		...(AFRICA_FRANCOPHONE_CODES.has(country) ? FRANCOPHONE_AFRICA : []),
		...(BY_COUNTRY[country] ?? []),
	];
}

const MAX_CITED = 20;

/** Cited sites first (busiest first, the brand's and competitors' own sites left out), then the fixed lists. */
export function placesFor(signals: Pick<KitSignals, "brand" | "competitors" | "citedDomains" | "profile">): Place[] {
	const own = [...signals.brand.domains, ...signals.competitors.flatMap((rival) => rival.domains)];
	const listed = (signals.profile.listedOn ?? []).map(domainOf);
	const cited: Place[] = signals.citedDomains
		.filter((row) => !onDomains(row.domain, own))
		.slice(0, MAX_CITED)
		.map((row) => ({
			domain: domainOf(row.domain),
			kind: placeKind(row.domain),
			citations: row.count,
			why: {
				fr: `Cité ${row.count} fois par les IA dans leurs réponses à vos questions.`,
				en: `Cited ${row.count} times by AI in answers to your questions.`,
			},
		}));
	const fixed: Place[] = fixedPlaces(signals.brand.country).map(([domain, kind]) => ({
		domain,
		kind,
		citations: null,
		why: {
			fr: "Annuaire ou média de référence de votre marché (à vérifier).",
			en: "A reference directory or media outlet in your market (to check).",
		},
	}));
	const seen = new Set<string>();
	return [...cited, ...fixed].filter((place) => {
		if (seen.has(place.domain) || listed.includes(place.domain)) return false;
		seen.add(place.domain);
		return true;
	});
}
