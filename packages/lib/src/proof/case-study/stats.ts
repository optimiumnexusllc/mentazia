/**
 * The uncertainty Mentazia shows next to a rate measured on AI answers. Answers vary from one run to the next,
 * so a visibility rate is a sample: the Wilson interval gives its 95% range, and a two-proportion test says
 * whether a before/after change is larger than that noise.
 */

const Z_95 = 1.959963984540054;

export interface Interval {
	low: number;
	high: number;
}

/** 95% Wilson score interval of successes/trials; null with no trials. */
export function wilsonInterval(successes: number, trials: number, z = Z_95): Interval | null {
	if (trials <= 0) return null;
	const p = successes / trials;
	const z2 = z * z;
	const denominator = 1 + z2 / trials;
	const center = (p + z2 / (2 * trials)) / denominator;
	const margin = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
	return { low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
}

/** Abramowitz–Stegun 7.1.26, accurate to 1.5e-7: enough for a p-value shown to two decimals. */
function erf(x: number): number {
	const sign = x < 0 ? -1 : 1;
	const t = 1 / (1 + 0.3275911 * Math.abs(x));
	const y =
		1 -
		((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
	return sign * y;
}

/** Two-sided p-value of the difference between two proportions (pooled z-test); null when it cannot be computed. */
export function twoProportionPValue(
	before: { successes: number; trials: number },
	after: { successes: number; trials: number },
): number | null {
	if (before.trials <= 0 || after.trials <= 0) return null;
	const pooled = (before.successes + after.successes) / (before.trials + after.trials);
	const se = Math.sqrt(pooled * (1 - pooled) * (1 / before.trials + 1 / after.trials));
	if (se === 0) return before.successes / before.trials === after.successes / after.trials ? 1 : 0;
	const z = Math.abs(after.successes / after.trials - before.successes / before.trials) / se;
	return 1 - erf(z / Math.SQRT2);
}
