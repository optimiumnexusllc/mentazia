import { describe, expect, it } from "vitest";
import { shouldAskProvider } from "./mobile-money-poll";

const NOW = Date.parse("2026-12-14T10:00:00Z");
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

describe("payment return page", () => {
	it("keeps asking about a failed attempt while the customer can still pay on the provider's page", () => {
		expect(shouldAskProvider({ status: "failed", createdAt: ago(5), lastCheckedAt: ago(1) }, NOW)).toBe(true);
		const HOURS_3 = 180;
		expect(shouldAskProvider({ status: "failed", createdAt: ago(HOURS_3), lastCheckedAt: ago(1) }, NOW)).toBe(false);
	});

	it("asks about a pending payment at most every ten seconds, and never about a settled one", () => {
		expect(shouldAskProvider({ status: "pending", createdAt: ago(5), lastCheckedAt: new Date(NOW - 2_000) }, NOW)).toBe(
			false,
		);
		expect(shouldAskProvider({ status: "pending", createdAt: ago(5), lastCheckedAt: null }, NOW)).toBe(true);
		expect(shouldAskProvider({ status: "succeeded", createdAt: ago(5), lastCheckedAt: null }, NOW)).toBe(false);
	});
});
