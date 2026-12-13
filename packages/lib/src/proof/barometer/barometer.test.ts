import { describe, expect, it } from "vitest";
import { brandsNamed, computeSnapshot, MIN_BAROMETER_ANSWERS } from "./compute";

const brands = [
	{ name: "Orange Money", aliases: ["OM"] },
	{ name: "Wave", aliases: [] },
	{ name: "Free Money", aliases: [] },
];

describe("barometer", () => {
	it("finds brands by name or variant, as whole words only", () => {
		expect(brandsNamed("Utilisez Wave ou OM pour payer.", brands)).toEqual(["Orange Money", "Wave"]);
		expect(brandsNamed("Les vagues (waves) et le mot OMBRE", brands)).toEqual([]);
	});

	it("ranks brands by visibility with a 95% interval and flags thin months", () => {
		const answer = (model: string, text: string | null, localization: string | null = "native") => ({
			model,
			prompt: "q",
			text,
			localization,
		});
		const answers = [
			...Array.from({ length: 20 }, () => answer("chatgpt", "Wave est le plus utilisé, puis Orange Money.")),
			...Array.from({ length: 20 }, () => answer("gemini", "Orange Money domine.", "none")),
			answer("gemini", null),
		];
		const snapshot = computeSnapshot({
			month: "2026-12",
			sector: { fr: "Mobile money", en: "Mobile money" },
			country: "SN",
			language: "fr",
			brands,
			answers,
			now: new Date("2026-12-13T00:00:00Z"),
		});
		expect(snapshot.answers).toBe(40);
		expect(snapshot.unlocalized).toBe(20);
		expect(snapshot.brands.map((b) => [b.name, b.mentions])).toEqual([
			["Orange Money", 40],
			["Wave", 20],
			["Free Money", 0],
		]);
		expect(snapshot.brands[1]?.visibility).toBe(0.5);
		expect(snapshot.brands[1]?.interval.low).toBeGreaterThan(0.33);
		expect(snapshot.brands[1]?.byEngine).toEqual([
			{ model: "chatgpt", answers: 20, mentions: 20 },
			{ model: "gemini", answers: 20, mentions: 0 },
		]);
		expect(snapshot.sufficient).toBe(40 >= MIN_BAROMETER_ANSWERS);
	});
});
