/**
 * Token buckets in memory, one per key. A restart refills them, which is fine
 * for their purpose: keeping one site, or one guesser, from flooding the
 * collection endpoint.
 */

const MS_PER_SECOND = 1_000;
const MAX_BUCKETS = 50_000;

interface Bucket {
	tokens: number;
	at: number;
}

export interface Limit {
	capacity: number;
	perSecond: number;
}

export class RateLimiter {
	private readonly buckets = new Map<string, Bucket>();

	constructor(private readonly limit: Limit) {}

	take(key: string, cost = 1, now = Date.now()): boolean {
		const bucket = this.buckets.get(key) ?? { tokens: this.limit.capacity, at: now };
		const refill = ((now - bucket.at) / MS_PER_SECOND) * this.limit.perSecond;
		bucket.tokens = Math.min(this.limit.capacity, bucket.tokens + refill);
		bucket.at = now;
		if (this.buckets.size >= MAX_BUCKETS && !this.buckets.has(key)) this.buckets.clear();
		this.buckets.set(key, bucket);
		if (bucket.tokens < cost) return false;
		bucket.tokens -= cost;
		return true;
	}
}
