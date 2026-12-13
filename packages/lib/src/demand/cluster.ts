/**
 * Groups keywords and questions into topics without embeddings: each text is
 * reduced to its meaningful stems, rare stems weigh more than common ones (IDF),
 * and texts join the topic whose core they share the most with. Deterministic:
 * the same inputs give the same topics and keys, month after month.
 */

import { signature, words } from "../content/keywords";

export interface ClusterItem {
	text: string;
	/** Demand or signal: heavier items found topics first and name them. */
	weight: number;
}

export interface Cluster {
	key: string;
	label: string;
	items: ClusterItem[];
	weight: number;
	core: string[];
}

/** Weighted overlap needed to join a topic. */
export const JOIN_THRESHOLD = 0.34;
/** Two topics whose cores overlap this much are one. */
const MERGE_THRESHOLD = 0.6;
/** A stem is part of a topic's core when this share of its items carry it. */
const CORE_SHARE = 0.5;
const KEY_STEMS = 2;

type Weights = Map<string, number>;

function stemCounts(sets: readonly Set<string>[]): Map<string, number> {
	return sets
		.flatMap((set) => [...set])
		.reduce((found, stem) => found.set(stem, (found.get(stem) ?? 0) + 1), new Map<string, number>());
}

function idf(sets: readonly Set<string>[]): Weights {
	const counts = stemCounts(sets);
	return new Map([...counts].map(([stem, count]) => [stem, Math.log(1 + sets.length / count)]));
}

function weighted(stems: Iterable<string>, weights: Weights): number {
	return [...stems].reduce((sum, stem) => sum + (weights.get(stem) ?? 0), 0);
}

/** IDF-weighted Jaccard: sharing a rare word counts more than sharing a common one. */
export function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>, weights: Weights): number {
	const union = new Set([...a, ...b]);
	const total = weighted(union, weights);
	if (total === 0) return 0;
	return (
		weighted(
			[...a].filter((stem) => b.has(stem)),
			weights,
		) / total
	);
}

interface Working {
	items: { item: ClusterItem; stems: Set<string> }[];
	core: Set<string>;
}

function coreOf(members: Working["items"]): Set<string> {
	const counts = stemCounts(members.map((member) => member.stems));
	return new Set([...counts].filter(([, count]) => count / members.length >= CORE_SHARE).map(([stem]) => stem));
}

const byWeight = (a: ClusterItem, b: ClusterItem) => b.weight - a.weight || a.text.localeCompare(b.text);

function assign(entries: { item: ClusterItem; stems: Set<string> }[], weights: Weights): Working[] {
	return entries.reduce<Working[]>((clusters, entry) => {
		const scored = clusters
			.map((cluster) => ({ cluster, score: overlap(entry.stems, cluster.core, weights) }))
			.filter((candidate) => candidate.score >= JOIN_THRESHOLD)
			.sort((a, b) => b.score - a.score);
		const best = scored[0]?.cluster;
		if (!best) {
			clusters.push({ items: [entry], core: new Set(entry.stems) });
			return clusters;
		}
		best.items.push(entry);
		best.core = coreOf(best.items);
		if (best.core.size === 0) best.core = new Set(best.items[0]?.stems);
		return clusters;
	}, []);
}

function merge(clusters: Working[], weights: Weights): Working[] {
	return clusters.reduce<Working[]>((kept, cluster) => {
		const twin = kept.find((other) => overlap(other.core, cluster.core, weights) >= MERGE_THRESHOLD);
		if (!twin) {
			kept.push(cluster);
			return kept;
		}
		twin.items.push(...cluster.items);
		const merged = coreOf(twin.items);
		twin.core = merged.size > 0 ? merged : twin.core;
		return kept;
	}, []);
}

/** The core's most specific stems, sorted; a second topic with the same ones gets a number. */
function keyOf(core: ReadonlySet<string>, weights: Weights, taken: Set<string>): string {
	const ranked = [...core].sort((a, b) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0) || a.localeCompare(b));
	const base = ranked.slice(0, KEY_STEMS).sort().join("-") || "misc";
	const suffixes = Array.from({ length: taken.size + 1 }, (_, index) => index);
	const free = suffixes.map((index) => (index === 0 ? base : `${base}-${index + 1}`)).find((key) => !taken.has(key));
	const key = free ?? `${base}-${taken.size + 1}`;
	taken.add(key);
	return key;
}

/** Topics kept per brand: enough to cover a market, few enough to read. */
export const MAX_TOPICS = 30;

/**
 * Topics, heaviest first. Texts made only of stopwords or of the brand's own name
 * fall out; `brandTerms` never found a topic on their own.
 */
export function clusterTexts(
	items: readonly ClusterItem[],
	brandTerms: readonly string[] = [],
	limit = MAX_TOPICS,
): Cluster[] {
	const brandStems = new Set(brandTerms.flatMap((term) => [...signature(term)]));
	const seen = new Set<string>();
	const entries = [...items]
		.filter((item) => {
			const norm = words(item.text).join(" ");
			if (!norm || seen.has(norm)) return false;
			seen.add(norm);
			return true;
		})
		.sort(byWeight)
		.map((item) => ({ item, stems: new Set([...signature(item.text)].filter((stem) => !brandStems.has(stem))) }))
		.filter((entry) => entry.stems.size > 0);
	const weights = idf(entries.map((entry) => entry.stems));
	const working = merge(assign(entries, weights), weights);
	const taken = new Set<string>();
	return working
		.map((cluster) => {
			const sorted = cluster.items.map((entry) => entry.item).sort(byWeight);
			return {
				items: sorted,
				weight: sorted.reduce((sum, item) => sum + Math.max(0, item.weight), 0),
				core: [...cluster.core].sort(),
				label: sorted[0]?.text ?? "",
				coreSet: cluster.core,
			};
		})
		.sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label))
		.slice(0, limit)
		.map(({ coreSet, ...cluster }) => ({ ...cluster, key: keyOf(coreSet, weights, taken) }));
}

/** The topic a text belongs to, if any: how tracked prompts and new questions find theirs. */
export function topicFor<T extends { core: readonly string[] }>(
	text: string,
	clusters: readonly T[],
	threshold = JOIN_THRESHOLD,
): T | null {
	const stems = signature(text);
	if (stems.size === 0) return null;
	const all = clusters.map((cluster) => new Set(cluster.core));
	const weights = idf([stems, ...all]);
	const scored = clusters
		.map((cluster, index) => ({ cluster, score: overlap(stems, all[index] as Set<string>, weights) }))
		.filter((entry) => entry.score >= threshold)
		.sort((a, b) => b.score - a.score);
	return scored[0]?.cluster ?? null;
}
