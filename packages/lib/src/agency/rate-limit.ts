/**
 * A fixed-window counter per key, in memory. One web process serves the public
 * links, so this is enough to stop a script hammering a feed; it resets on
 * restart, which only ever errs toward letting requests through.
 */
export class FixedWindowLimiter {
	private readonly windows = new Map<string, { start: number; count: number }>();

	constructor(
		private readonly limit: number,
		private readonly windowMs: number,
		private readonly maxKeys = 10_000,
	) {}

	take(key: string, now = Date.now()): boolean {
		const current = this.windows.get(key);
		if (!current || now - current.start >= this.windowMs) {
			if (this.windows.size >= this.maxKeys) this.sweep(now);
			this.windows.set(key, { start: now, count: 1 });
			return true;
		}
		if (current.count >= this.limit) return false;
		current.count += 1;
		return true;
	}

	private sweep(now: number): void {
		for (const [key, window] of this.windows) {
			if (now - window.start >= this.windowMs) this.windows.delete(key);
		}
		if (this.windows.size >= this.maxKeys) this.windows.clear();
	}
}

/** A short-lived cache of rendered responses, so a sheet refreshing every few minutes costs one query. */
export class TtlCache<T> {
	private readonly entries = new Map<string, { at: number; value: T }>();

	constructor(
		private readonly ttlMs: number,
		private readonly maxEntries = 500,
	) {}

	get(key: string, now = Date.now()): T | undefined {
		const entry = this.entries.get(key);
		if (!entry) return undefined;
		if (now - entry.at >= this.ttlMs) {
			this.entries.delete(key);
			return undefined;
		}
		return entry.value;
	}

	set(key: string, value: T, now = Date.now()): void {
		if (this.entries.size >= this.maxEntries) this.entries.clear();
		this.entries.set(key, { at: now, value });
	}

	deleteWhere(predicate: (key: string) => boolean): void {
		for (const key of this.entries.keys()) if (predicate(key)) this.entries.delete(key);
	}
}
