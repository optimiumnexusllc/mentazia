import { NO_PLAN_ENTITLEMENTS, UNLIMITED_ENTITLEMENTS } from "@workspace/config/entitlements";
import { describe, expect, it } from "vitest";
import { brandsOverLimit, brandsWithinLimit, isOverBrandLimit } from "./brand-limit";

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const brands = [
	{ id: "newest", createdAt: day(3), enabled: true },
	{ id: "oldest", createdAt: day(1), enabled: true },
	{ id: "middle", createdAt: day(2), enabled: true },
];
const starter = { unlimited: false, maxBrands: 1 };

describe("the brands a plan runs after a downgrade", () => {
	it("keeps the oldest enabled brands up to the plan's count", () => {
		expect([...brandsWithinLimit(brands, 2)].sort()).toEqual(["middle", "oldest"]);
		expect(isOverBrandLimit(brands[1], brands, starter)).toBe(false);
		expect(isOverBrandLimit(brands[0], brands, starter)).toBe(true);
		expect(isOverBrandLimit(brands[2], brands, starter)).toBe(true);
		expect([...brandsOverLimit(brands, starter)].sort()).toEqual(["middle", "newest"]);
	});

	it("gives a disabled brand's place to the next one, so the customer picks which brands run", () => {
		const oldestOff = brands.map((brand) => (brand.id === "oldest" ? { ...brand, enabled: false } : brand));
		expect([...brandsWithinLimit(oldestOff, 1)]).toEqual(["middle"]);
		expect(isOverBrandLimit({ id: "oldest", enabled: false }, oldestOff, starter)).toBe(false);
	});

	it("never stops a brand where the plan sets no brand limit", () => {
		expect(isOverBrandLimit(brands[0], brands, UNLIMITED_ENTITLEMENTS)).toBe(false);
		expect(isOverBrandLimit(brands[0], brands, { unlimited: false, maxBrands: null })).toBe(false);
	});

	it("stops every brand of an organization whose plan includes none", () => {
		expect(isOverBrandLimit(brands[1], brands, NO_PLAN_ENTITLEMENTS)).toBe(true);
	});
});
