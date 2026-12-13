import { describe, expect, it } from "vitest";
import { nextSendAt, reportPeriodDays } from "./schedule";

const at = (iso: string) => new Date(iso);

describe("nextSendAt", () => {
	it("sends monthly reports on the 1st at 07:10 UTC", () => {
		expect(nextSendAt("monthly", at("2026-12-13T09:00:00Z")).toISOString()).toBe("2027-01-01T07:10:00.000Z");
		expect(nextSendAt("monthly", at("2026-12-01T07:00:00Z")).toISOString()).toBe("2026-12-01T07:10:00.000Z");
		expect(nextSendAt("monthly", at("2026-12-01T07:10:00Z")).toISOString()).toBe("2027-01-01T07:10:00.000Z");
	});

	it("rolls over the end of the year and short months", () => {
		expect(nextSendAt("monthly", at("2027-01-31T23:59:00Z")).toISOString()).toBe("2027-02-01T07:10:00.000Z");
	});

	it("sends weekly reports on Monday at 07:10 UTC", () => {
		// 2026-12-13 is a Sunday.
		expect(nextSendAt("weekly", at("2026-12-13T09:00:00Z")).toISOString()).toBe("2026-12-14T07:10:00.000Z");
		expect(nextSendAt("weekly", at("2026-12-14T07:00:00Z")).toISOString()).toBe("2026-12-14T07:10:00.000Z");
		expect(nextSendAt("weekly", at("2026-12-14T07:10:00Z")).toISOString()).toBe("2026-12-21T07:10:00.000Z");
		expect(nextSendAt("weekly", at("2026-12-29T10:00:00Z")).toISOString()).toBe("2027-01-04T07:10:00.000Z");
	});

	it("covers the days since the previous send", () => {
		expect(reportPeriodDays("weekly")).toBe(7);
		expect(reportPeriodDays("monthly")).toBe(30);
	});
});
