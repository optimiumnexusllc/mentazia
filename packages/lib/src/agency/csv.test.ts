import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "./csv";

describe("CSV", () => {
	it("quotes what needs quoting and leaves numbers as numbers", () => {
		expect(
			toCsv(
				["a", "b"],
				[
					["x, y", 0.25],
					['say "hi"', null],
					["line\nbreak", -0.5],
				],
			),
		).toBe('a,b\r\n"x, y",0.25\r\n"say ""hi""",\r\n"line\nbreak",-0.5\r\n');
	});

	it("keeps a spreadsheet from running text as a formula", () => {
		expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
		expect(csvCell("+1")).toBe("'+1");
		expect(csvCell("@cmd")).toBe("'@cmd");
		expect(csvCell("-2")).toBe("'-2");
		expect(csvCell(-2)).toBe("-2");
	});

	it("writes no value for non-finite numbers", () => {
		expect(csvCell(Number.NaN)).toBe("");
		expect(csvCell(Number.POSITIVE_INFINITY)).toBe("");
	});
});
