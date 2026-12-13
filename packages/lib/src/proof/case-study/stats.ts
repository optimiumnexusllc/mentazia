/**
 * The uncertainty Mentazia shows next to a rate measured on AI answers. Answers vary from one run to the next,
 * so a visibility rate is a sample. Answers to the same question are alike, so the question, not the answer, is
 * the unit of sampling: intervals use the Wilson score on an effective sample size, and a before/after change is
 * tested question by question (paired, cluster-robust).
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

/** Lanczos approximation (g = 7, n = 9), accurate to about 15 digits for x > 0. */
function logGamma(x: number): number {
	const c = [
		0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
		12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
	];
	if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
	const z = x - 1;
	let sum = c[0] as number;
	for (let i = 1; i < 9; i++) sum += (c[i] as number) / (z + i);
	const t = z + 7.5;
	return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

/** Continued fraction of the incomplete beta function (modified Lentz). */
function betaFraction(x: number, a: number, b: number): number {
	const tiny = 1e-300;
	let c = 1;
	let d = 1 - ((a + b) * x) / (a + 1);
	d = 1 / (Math.abs(d) < tiny ? tiny : d);
	let result = d;
	for (let m = 1; m <= 200; m++) {
		for (const numerator of [
			(m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)),
			(-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1)),
		]) {
			d = 1 + numerator * d;
			d = 1 / (Math.abs(d) < tiny ? tiny : d);
			c = 1 + numerator / c;
			c = Math.abs(c) < tiny ? tiny : c;
			result *= d * c;
		}
		if (Math.abs(d * c - 1) < 1e-12) break;
	}
	return result;
}

/** Regularized incomplete beta I_x(a, b). */
function incompleteBeta(x: number, a: number, b: number): number {
	if (x <= 0) return 0;
	if (x >= 1) return 1;
	const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
	return x < (a + 1) / (a + b + 2) ? (front * betaFraction(x, a, b)) / a : 1 - (front * betaFraction(1 - x, b, a)) / b;
}

/** Two-sided p-value of a Student t statistic. */
export function studentTwoSidedPValue(t: number, degreesOfFreedom: number): number {
	return incompleteBeta(degreesOfFreedom / (degreesOfFreedom + t * t), degreesOfFreedom / 2, 0.5);
}

/** Answers to one tracked question in one period. */
export interface Cluster {
	successes: number;
	trials: number;
}

const totals = (clusters: readonly Cluster[]) =>
	clusters.reduce(
		(sum, cluster) => ({ successes: sum.successes + cluster.successes, trials: sum.trials + cluster.trials }),
		{ successes: 0, trials: 0 },
	);

/** Each question's share of the deviation of the pooled rate (linearized ratio estimator). */
function residuals(clusters: readonly Cluster[]): number[] {
	const { successes, trials } = totals(clusters);
	if (trials === 0) return clusters.map(() => 0);
	const rate = successes / trials;
	return clusters.map((cluster) => (cluster.successes - rate * cluster.trials) / trials);
}

const clusteredVariance = (values: readonly number[]) =>
	values.length < 2 ? Number.NaN : (values.length / (values.length - 1)) * values.reduce((sum, v) => sum + v * v, 0);

/**
 * 95% interval of a pooled rate whose answers come in groups (one per question): the Wilson interval on the
 * effective sample size, the answer count divided by the design effect the spread between questions implies.
 * Never narrower than the Wilson interval on the raw count.
 */
export function clusteredInterval(clusters: readonly Cluster[]): Interval | null {
	const { successes, trials } = totals(clusters);
	if (trials <= 0) return null;
	const rate = successes / trials;
	const binomial = (rate * (1 - rate)) / trials;
	const clustered = clusteredVariance(residuals(clusters));
	const designEffect =
		clusters.length < 2 ? trials : binomial > 0 && Number.isFinite(clustered) ? Math.max(1, clustered / binomial) : 1;
	const effective = trials / designEffect;
	return wilsonInterval(rate * effective, effective);
}

/**
 * Two-sided p-value of the change of a pooled rate between two periods measured on the same questions. Each
 * question is one paired unit: the variance of the change comes from how much it differs from one question to
 * the next (cluster-robust, paired), never taken below the variance of independent answers, and the test uses
 * Student's t with one degree of freedom less than the number of questions. Null with fewer than two questions.
 */
export function pairedClusterPValue(before: readonly Cluster[], after: readonly Cluster[]): number | null {
	if (before.length !== after.length || before.length < 2) return null;
	const b = totals(before);
	const a = totals(after);
	if (b.trials === 0 || a.trials === 0) return null;
	const rb = residuals(before);
	const ra = residuals(after);
	const pooled = (a.successes + b.successes) / (a.trials + b.trials);
	const independent = pooled * (1 - pooled) * (1 / a.trials + 1 / b.trials);
	const variance = Math.max(independent, clusteredVariance(ra.map((value, index) => value - (rb[index] as number))));
	const delta = a.successes / a.trials - b.successes / b.trials;
	if (!(variance > 0)) return delta === 0 ? 1 : null;
	return studentTwoSidedPValue(delta / Math.sqrt(variance), before.length - 1);
}
