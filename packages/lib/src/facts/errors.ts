/**
 * How wrong claims become tracked errors, with no I/O: which claims are the same error,
 * how a sighting or a clean collection day moves one, and where it probably comes from.
 */

import {
	type ErrorStatus,
	FIXED_AFTER_CLEAN_DAYS,
	importanceRank,
	isErrorStatus,
	OPEN_ERROR_STATUSES,
} from "./catalog";

/** "+225 07-00 00.00" and "+22507000000" are the same value; so are "Société" and "societe". */
export function normalizeValue(value: string): string {
	return (
		value
			.normalize("NFD")
			// Combining marks: the accent of "é" once split, not "e".
			.replace(/\p{M}/gu, "")
			.toLowerCase()
			// Runs of anything but letters and digits: "-." in "07-00.00", not "07".
			.replace(/[^\p{L}\p{N}]+/gu, " ")
			.trim()
			// A space between two digits: "7 0" in "07 00", not "a 0".
			.replace(/(\d) (?=\d)/g, "$1")
	);
}

/** The same fact with the same wrong value, whatever the wording around it. */
export function errorFingerprint(claim: { factId: string | null; factLabel: string; stated: string }): string {
	const fact = claim.factId ?? `label:${normalizeValue(claim.factLabel)}`;
	return `${fact}|${normalizeValue(claim.stated)}`;
}

export interface TrackedError {
	status: string;
	lastSeenAt: Date;
	models: string[];
	seenIn: string[];
	cleanDays: number;
	lastCleanDay: string | null;
	occurrences: number;
}

export type ErrorPatch = Partial<TrackedError> & { statusChangedAt?: Date };

/** The question and model an answer came from. */
export interface AnswerSource {
	at: Date;
	model: string;
	promptId: string;
}

export const seenInKey = (answer: { promptId: string; model: string }) => `${answer.promptId}|${answer.model}`;

const ISO_DAY_LENGTH = "YYYY-MM-DD".length;

export function utcDay(date: Date): string {
	return date.toISOString().slice(0, ISO_DAY_LENGTH);
}

export function isOpenStatus(status: string): boolean {
	return (OPEN_ERROR_STATUSES as readonly string[]).includes(status);
}

/** The error seen again: the count of clean days starts over, and a fixed error reopens. */
export function applySighting(error: TrackedError, sighting: AnswerSource): ErrorPatch {
	const key = seenInKey(sighting);
	const patch: ErrorPatch = {
		occurrences: error.occurrences + 1,
		lastSeenAt: new Date(Math.max(sighting.at.getTime(), error.lastSeenAt.getTime())),
		models: error.models.includes(sighting.model) ? error.models : [...error.models, sighting.model],
		seenIn: error.seenIn.includes(key) ? error.seenIn : [...error.seenIn, key],
		cleanDays: 0,
		lastCleanDay: null,
	};
	if (error.status === "fixed") return { ...patch, status: "new", statusChangedAt: sighting.at };
	return patch;
}

/**
 * A checked answer that did not repeat the error. It counts once per UTC day, only when the
 * same model answered the same question where the error was seen (an answer about something
 * else proves nothing), and only after the day it was last seen. Null: nothing changes.
 */
export function applyCleanCheck(
	error: TrackedError,
	check: AnswerSource,
	threshold = FIXED_AFTER_CLEAN_DAYS,
): ErrorPatch | null {
	if (!isOpenStatus(error.status) || !error.seenIn.includes(seenInKey(check))) return null;
	const day = utcDay(check.at);
	if (day <= utcDay(error.lastSeenAt) || day === error.lastCleanDay) return null;
	const cleanDays = error.cleanDays + 1;
	if (cleanDays >= threshold) return { cleanDays, lastCleanDay: day, status: "fixed", statusChangedAt: check.at };
	return { cleanDays, lastCleanDay: day };
}

/** The statuses a person may give an error: any other than the one it has. */
export function canSetStatus(from: string, to: string): to is ErrorStatus {
	return isErrorStatus(to) && from !== to;
}

/** A person's change of status; reopening clears the count toward "fixed". */
export function manualStatusPatch(to: ErrorStatus, at: Date): ErrorPatch {
	const patch: ErrorPatch = { status: to, statusChangedAt: at };
	return isOpenStatus(to) ? { ...patch, cleanDays: 0, lastCleanDay: null } : patch;
}

/** Gravest first: the fact's importance, then how often AI repeats it, then the latest. */
export function bySeverity(
	a: { importance: string; occurrences: number; lastSeenAt: Date },
	b: { importance: string; occurrences: number; lastSeenAt: Date },
): number {
	return (
		importanceRank(b.importance) - importanceRank(a.importance) ||
		b.occurrences - a.occurrences ||
		b.lastSeenAt.getTime() - a.lastSeenAt.getTime()
	);
}

export function domainOf(url: string): string | null {
	try {
		// A leading "www.": matches "www.example.com", not "wwwexample.com".
		return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
	} catch {
		return null;
	}
}

const PROBABLE_SOURCES_SHOWN = 5;

/** The domains the faulty answers cite most, each counted once per answer. */
export function probableSources(
	occurrences: readonly { sources: readonly string[] }[],
	limit = PROBABLE_SOURCES_SHOWN,
): { domain: string; count: number }[] {
	const counts = occurrences
		.flatMap((occurrence) => [
			...new Set(occurrence.sources.map(domainOf).filter((domain): domain is string => domain !== null)),
		])
		.reduce((map, domain) => map.set(domain, (map.get(domain) ?? 0) + 1), new Map<string, number>());
	return [...counts.entries()]
		.map(([domain, count]) => ({ domain, count }))
		.sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
		.slice(0, limit);
}

/** Share of checked claims that matched the facts; null with nothing to judge. */
export function accuracyRate(supported: number, contradicted: number): number | null {
	const judged = supported + contradicted;
	return judged === 0 ? null : supported / judged;
}
