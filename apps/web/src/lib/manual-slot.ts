import { tl } from "@workspace/i18n";

const lastManual = new Map<string, number>();

/**
 * Lets a brand run a costly or quota-bound action by hand at most once per `gapMs`;
 * the nightly sync covers the rest. In memory: a restart resets the counters.
 */
export function takeManualSlot(key: string, gapMs = 60_000, now = Date.now()): void {
	const last = lastManual.get(key) ?? 0;
	if (now - last < gapMs) {
		const minutes = Math.ceil((gapMs - (now - last)) / 60_000);
		throw new Error(
			minutes <= 1
				? tl("Patientez une minute avant de relancer.", "Wait a minute before trying again.")
				: tl(`Patientez ${minutes} minutes avant de relancer.`, `Wait ${minutes} minutes before trying again.`),
		);
	}
	lastManual.set(key, now);
}
