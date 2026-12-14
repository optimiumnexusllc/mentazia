/**
 * A small in-memory cache for responses the server draws itself (share images,
 * Markdown): at most `max` entries, each for `ttlMs`, and one computation per
 * key at a time, so a burst of requests for the same page costs one render.
 */

export interface TtlCacheOptions {
	max: number;
	ttlMs: number;
	now?: () => number;
}

export class TtlCache<V> {
	readonly #entries = new Map<string, { value: V; expires: number }>();
	readonly #pending = new Map<string, Promise<V>>();
	readonly #max: number;
	readonly #ttlMs: number;
	readonly #now: () => number;

	constructor({ max, ttlMs, now = Date.now }: TtlCacheOptions) {
		this.#max = max;
		this.#ttlMs = ttlMs;
		this.#now = now;
	}

	get size(): number {
		return this.#entries.size;
	}

	get(key: string): V | undefined {
		const entry = this.#entries.get(key);
		if (!entry) return undefined;
		if (entry.expires <= this.#now()) {
			this.#entries.delete(key);
			return undefined;
		}
		// Re-inserting moves the key to the end: the first key is always the least recently used.
		this.#entries.delete(key);
		this.#entries.set(key, entry);
		return entry.value;
	}

	/** Whether a live entry is kept, without counting as a use. */
	has(key: string): boolean {
		const entry = this.#entries.get(key);
		return entry !== undefined && entry.expires > this.#now();
	}

	delete(key: string): void {
		this.#entries.delete(key);
	}

	set(key: string, value: V): void {
		this.#entries.delete(key);
		this.#entries.set(key, { value, expires: this.#now() + this.#ttlMs });
		const excess = [...this.#entries.keys()].slice(0, Math.max(0, this.#entries.size - this.#max));
		excess.forEach((oldest) => {
			this.#entries.delete(oldest);
		});
	}

	async #computeAndKeep(key: string, compute: () => Promise<V>, keep: (value: V) => boolean): Promise<V> {
		try {
			const value = await compute();
			if (keep(value)) this.set(key, value);
			return value;
		} finally {
			this.#pending.delete(key);
		}
	}

	/** The cached value, or the one `compute` returns; `keep` decides whether that value is stored. */
	async getOrCompute(key: string, compute: () => Promise<V>, keep: (value: V) => boolean = () => true): Promise<V> {
		const cached = this.get(key);
		if (cached !== undefined) return cached;
		const running = this.#pending.get(key);
		if (running) return running;
		const promise = this.#computeAndKeep(key, compute, keep);
		this.#pending.set(key, promise);
		return promise;
	}
}
