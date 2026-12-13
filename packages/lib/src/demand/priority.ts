/**
 * How much a candidate prompt is worth tracking: estimated volume × commercial
 * intent × visibility gap × ease, each between 0.1 and 1. The score is their
 * geometric mean on 100, so it moves like their product but reads like a grade.
 */

import type { DemandIntent, PriorityFactors } from "../db/schema-demand";

const FLOOR = 0.1;
const CEILING = 1;
const SCALE = 100;
const FACTOR_COUNT = 4;
const DECIMALS = 100;

export const INTENT_WEIGHT: Record<DemandIntent, number> = {
	transactional: 1,
	commercial: 0.9,
	informational: 0.55,
	support: 0.45,
	navigational: 0.4,
};

/** Volume factor when nothing is known: unknown demand is neither nothing nor a lot. */
const UNKNOWN_VOLUME = 0.3;
/** Gap factor when the brand's visibility on the topic is not measured yet. */
const UNKNOWN_GAP = 0.6;
const COMPETITOR_GAP_BONUS = 0.15;
const BASE_EASE = 0.5;
const PRESENT_EASE_BONUS = 0.25;
const LONG_TAIL_EASE_BONUS = 0.1;
const CROWDED_EASE_PENALTY = 0.15;
const LONG_TAIL_WORDS = 5;
const CROWDED_COMPETITORS = 3;
/** The largest volume among candidates is compared to at least this, so a list of tiny topics isn't all "high volume". */
const MIN_REFERENCE_VOLUME = 100;

const bound = (value: number) => (Number.isFinite(value) ? Math.min(CEILING, Math.max(FLOOR, value)) : FLOOR);
const rounded = (value: number) => Math.round(value * DECIMALS) / DECIMALS;

export interface PriorityInput {
	/** Estimated monthly prompts (mid), null when unknown. */
	volume: number | null;
	/** Largest volume among the candidates ranked together. */
	referenceVolume: number;
	intent: DemandIntent;
	/** Share of answers on the topic that name the brand (0-1), null when not measured. */
	brandShare: number | null;
	/** Competitors seen in answers or AI Overview sources for it. */
	competitors: number;
	/** The brand already shows up for it (Search Console impressions, a ranking page, an AI Overview citation). */
	present: boolean;
	contentWords: number;
}

export function priorityFactors(input: PriorityInput): PriorityFactors {
	const reference = Math.max(MIN_REFERENCE_VOLUME, input.referenceVolume);
	const volume =
		input.volume === null || !Number.isFinite(input.volume)
			? UNKNOWN_VOLUME
			: Math.log1p(Math.max(0, input.volume)) / Math.log1p(reference);
	const baseGap = input.brandShare === null ? UNKNOWN_GAP : 1 - input.brandShare;
	const gap = baseGap + (input.competitors > 0 ? COMPETITOR_GAP_BONUS : 0);
	const ease =
		BASE_EASE +
		(input.present ? PRESENT_EASE_BONUS : 0) +
		(input.contentWords >= LONG_TAIL_WORDS ? LONG_TAIL_EASE_BONUS : 0) -
		(input.competitors >= CROWDED_COMPETITORS ? CROWDED_EASE_PENALTY : 0);
	return {
		volume: rounded(bound(volume)),
		intent: rounded(bound(INTENT_WEIGHT[input.intent])),
		gap: rounded(bound(gap)),
		ease: rounded(bound(ease)),
	};
}

export function priorityScore(factors: PriorityFactors): number {
	const product = [factors.volume, factors.intent, factors.gap, factors.ease].map(bound).reduce((a, b) => a * b, 1);
	return Math.round(SCALE * product ** (1 / FACTOR_COUNT));
}
