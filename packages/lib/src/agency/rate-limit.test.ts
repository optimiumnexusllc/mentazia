import { describe, expect, it } from "vitest";
import { FixedWindowLimiter, TtlCache } from "./rate-limit";

describe("FixedWindowLimiter", () => {
	it("allows up to the limit per key and window", () => {
		const limiter = new FixedWindowLimiter(2, 1_000);
		expect(limiter.take("a", 0)).toBe(true);
		expect(limiter.take("a", 10)).toBe(true);
		expect(limiter.take("a", 20)).toBe(false);
		expect(limiter.take("b", 20)).toBe(true);
		expect(limiter.take("a", 1_000)).toBe(true);
	});

	it("never grows past its key budget", () => {
		const limiter = new FixedWindowLimiter(1, 1_000, 3);
		for (const key of ["a", "b", "c", "d", "e"]) expect(limiter.take(key, 0)).toBe(true);
	});
});

describe("TtlCache", () => {
	it("forgets entries after their time", () => {
		const cache = new TtlCache<string>(100);
		cache.set("k", "v", 0);
		expect(cache.get("k", 50)).toBe("v");
		expect(cache.get("k", 100)).toBeUndefined();
	});

	it("drops entries on demand", () => {
		const cache = new TtlCache<string>(100);
		cache.set("link-1|csv", "v", 0);
		cache.set("link-2|csv", "w", 0);
		cache.deleteWhere((key) => key.startsWith("link-1|"));
		expect(cache.get("link-1|csv", 1)).toBeUndefined();
		expect(cache.get("link-2|csv", 1)).toBe("w");
	});
});
