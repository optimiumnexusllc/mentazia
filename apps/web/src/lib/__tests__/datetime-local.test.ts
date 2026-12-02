import { describe, expect, it } from "vitest";
import { fromLocalInput, toLocalInput } from "../datetime-local";

describe("datetime-local", () => {
	it("round-trips a date through the input value", () => {
		const iso = new Date(2026, 11, 2, 14, 30).toISOString();
		expect(toLocalInput(iso)).toBe("2026-12-02T14:30");
		expect(fromLocalInput("2026-12-02T14:30")).toBe(iso);
	});

	it("treats empty or invalid values as no date", () => {
		expect(toLocalInput(null)).toBe("");
		expect(fromLocalInput("")).toBeNull();
		expect(fromLocalInput("pas une date")).toBeNull();
	});
});
