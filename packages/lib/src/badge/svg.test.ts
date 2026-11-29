import { describe, expect, it } from "vitest";
import { badgeSvg } from "./svg";

describe("badgeSvg", () => {
	it("shows the score and grade", () => {
		const svg = badgeSvg({ score: 82, grade: "B" });
		expect(svg.startsWith("<svg")).toBe(true);
		expect(svg).toContain(">82<");
		expect(svg).toContain(">B<");
		expect(svg).toContain("Score GEO Mentazia : 82/100");
	});

	it("clamps and rounds", () => {
		expect(badgeSvg({ score: 140.6, grade: "A" })).toContain(">100<");
		expect(badgeSvg({ score: -3, grade: "E" })).toContain(">0<");
	});

	it("shows a dash and no grade without a score", () => {
		const svg = badgeSvg({ score: null, grade: null });
		expect(svg).toContain(">—<");
		expect(svg).not.toContain('rx="6"');
	});

	it("never prints an unexpected grade", () => {
		expect(badgeSvg({ score: 50, grade: "<script>" })).not.toContain("<script>");
	});

	it("has a dark theme and English text, and no script", () => {
		const svg = badgeSvg({ score: 60, grade: "C", theme: "dark", locale: "en" });
		expect(svg).toContain("#111827");
		expect(svg).toContain("Verified by Mentazia");
		expect(svg).not.toMatch(/<script|href=|on\w+=/i);
	});
});
