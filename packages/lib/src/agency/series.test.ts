import { describe, expect, it } from "vitest";
import { buildDailySeries, seriesToCsv } from "./series";

const run = (day: string, model: string, runs: number, mentioned: number, sentiment = [0, 0, 0, 0]) => ({
	day,
	model,
	runs,
	mentioned,
	positive: sentiment[0],
	neutral: sentiment[1],
	negative: sentiment[2],
	mixed: sentiment[3],
});

describe("daily series", () => {
	const points = buildDailySeries(
		[
			run("2026-12-02", "gemini", 4, 1),
			run("2026-12-01", "chatgpt", 4, 2, [1, 0, 1, 0]),
			run("2026-12-01", "claude", 0, 0),
		],
		[{ day: "2026-12-01", model: "chatgpt", value: 6 }],
		[{ day: "2026-12-01", model: "chatgpt", value: 9 }],
	);

	it("computes each day and model's figures, oldest first", () => {
		expect(points).toEqual([
			{
				date: "2026-12-01",
				model: "chatgpt",
				runs: 4,
				visibility: 0.5,
				mentions: 2,
				citations: 9,
				shareOfVoice: 0.25,
				sentiment: 0.5,
			},
			{
				date: "2026-12-02",
				model: "gemini",
				runs: 4,
				visibility: 0.25,
				mentions: 1,
				citations: 0,
				shareOfVoice: 1,
				sentiment: null,
			},
		]);
	});

	it("leaves out days with no answers", () => {
		expect(points.some((point) => point.model === "claude")).toBe(false);
	});

	it("writes a CSV a spreadsheet can import", () => {
		const csv = seriesToCsv(points).split("\r\n");
		expect(csv[0]).toBe("date,model,answers,visibility,mentions,citations,share_of_voice,sentiment");
		expect(csv[1]).toBe("2026-12-01,chatgpt,4,0.5,2,9,0.25,0.5");
		expect(csv[2]).toBe("2026-12-02,gemini,4,0.25,1,0,1,");
	});
});
