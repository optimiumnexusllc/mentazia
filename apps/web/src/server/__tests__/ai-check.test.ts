import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/lib/db/db", () => ({ db: {} }));

const { takeDailyCheck } = await import("../ai-check");

describe("takeDailyCheck", () => {
	it("allows the daily budget, then refuses until the next UTC day", () => {
		const day1 = new Date("2026-11-30T08:00:00Z");
		expect(takeDailyCheck(day1, 2)).toBe(true);
		expect(takeDailyCheck(day1, 2)).toBe(true);
		expect(takeDailyCheck(day1, 2)).toBe(false);
		expect(takeDailyCheck(new Date("2026-12-01T00:00:01Z"), 2)).toBe(true);
	});

	it("is off with a zero budget", () => {
		expect(takeDailyCheck(new Date("2026-12-02T08:00:00Z"), 0)).toBe(false);
	});
});
