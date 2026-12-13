/**
 * Whether Wikidata already has an item for the brand: a name search, then the
 * candidates' official website (P856) compared with the brand's domains. A
 * name alone is never enough: many companies share one.
 */

import { onDomains } from "./signals";

const API = "https://www.wikidata.org/w/api.php";
const CANDIDATES = 5;
const TIMEOUT_MS = 8000;
const OFFICIAL_WEBSITE = "P856";
/** Wikimedia asks automated clients to say who they are. */
const USER_AGENT = "MentaziaGeoKit/1.0 (https://mentazia.com)";

export type WikidataFetch = (url: string) => Promise<unknown>;

const defaultFetch: WikidataFetch = async (url) => {
	const response = await fetch(url, {
		headers: { "user-agent": USER_AGENT, accept: "application/json" },
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`wikidata ${response.status}`);
	return response.json();
};

interface SearchResponse {
	search?: { id?: string; label?: string }[];
}

interface EntitiesResponse {
	entities?: Record<string, { claims?: Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]> }>;
}

function websites(entity: NonNullable<EntitiesResponse["entities"]>[string] | undefined): string[] {
	return (entity?.claims?.[OFFICIAL_WEBSITE] ?? [])
		.map((claim) => claim.mainsnak?.datavalue?.value)
		.filter((value): value is string => typeof value === "string");
}

/** The brand's item, false when none matches its domains, null when Wikidata could not be asked. */
export async function findWikidataItem(
	name: string,
	domains: readonly string[],
	language: string,
	fetchJson: WikidataFetch = defaultFetch,
): Promise<{ id: string; label: string } | false | null> {
	try {
		const search = new URLSearchParams({
			action: "wbsearchentities",
			search: name,
			language,
			uselang: language,
			type: "item",
			limit: String(CANDIDATES),
			format: "json",
		});
		const found = (await fetchJson(`${API}?${search}`)) as SearchResponse;
		const candidates = (found.search ?? []).filter((item): item is { id: string; label?: string } => Boolean(item.id));
		if (!candidates.length) return false;
		const params = new URLSearchParams({
			action: "wbgetentities",
			ids: candidates.map((item) => item.id).join("|"),
			props: "claims",
			format: "json",
		});
		const entities = ((await fetchJson(`${API}?${params}`)) as EntitiesResponse).entities ?? {};
		const match = candidates.find((item) => websites(entities[item.id]).some((site) => onDomains(site, domains)));
		return match ? { id: match.id, label: match.label ?? name } : false;
	} catch {
		return null;
	}
}
