import { describe, expect, it } from "vitest";
import {
	assessRisk,
	compareByRisk,
	connectionStates,
	type PortfolioBrand,
	TREND_DAYS,
	trendDays,
	visibilityFigures,
} from "./portfolio";

const NOW = new Date("2026-12-13T12:00:00Z");
const quiet = { robots: 0, lab: 0, accuracy: 0, total: 0 };

function brand(overrides: Partial<PortfolioBrand>): PortfolioBrand {
	const base = {
		brandId: "b",
		name: "B",
		slug: null,
		website: "https://b.example",
		enabled: true,
		onboarded: true,
		visibility: 0.4,
		previousVisibility: 0.4,
		visibilityDelta: 0,
		shareOfVoice: 0.5,
		answers: 100,
		trend: [],
		alerts: quiet,
		kit: null,
		lastAnswerAt: "2026-12-13T08:00:00Z",
		lastTeamActionAt: null,
		connections: [],
		...overrides,
	};
	return { ...base, risk: assessRisk(base, NOW) };
}

describe("visibilityFigures", () => {
	it("compares the last seven days with the seven before and draws one point a day", () => {
		const days = trendDays(NOW);
		expect(days).toHaveLength(TREND_DAYS);
		expect(days.at(-1)).toBe("2026-12-13");
		const rows = [
			...days.slice(-7).map((day) => ({ brandId: "b", day, runs: 10, mentioned: 2 })),
			...days.slice(-14, -7).map((day) => ({ brandId: "b", day, runs: 10, mentioned: 5 })),
		];
		const figures = visibilityFigures(rows, NOW);
		expect(figures.visibility).toBeCloseTo(0.2);
		expect(figures.previousVisibility).toBeCloseTo(0.5);
		expect(figures.visibilityDelta).toBe(-30);
		expect(figures.answers).toBe(70);
		expect(figures.trend[0]).toBeNull();
		expect(figures.trend.at(-1)).toBeCloseTo(0.2);
	});

	it("has no delta without a previous week", () => {
		const figures = visibilityFigures([{ brandId: "b", day: "2026-12-13", runs: 4, mentioned: 1 }], NOW);
		expect(figures.visibility).toBe(0.25);
		expect(figures.visibilityDelta).toBeNull();
	});
});

describe("assessRisk", () => {
	it("flags a brand whose tracking stopped and whose visibility fell as high risk", () => {
		const risk = assessRisk(
			{
				enabled: true,
				visibilityDelta: -12,
				alerts: quiet,
				connections: [],
				lastAnswerAt: "2026-12-01T00:00:00Z",
			},
			NOW,
		);
		expect(risk.level).toBe("high");
		expect(risk.reasons).toEqual(["no-recent-answers", "visibility-drop"]);
	});

	it("leaves a healthy brand low and does not count a paused brand's silence", () => {
		expect(brand({}).risk.level).toBe("low");
		expect(brand({ enabled: false, lastAnswerAt: null }).risk.reasons).toEqual([]);
	});

	it("adds alerts and broken connections", () => {
		const risk = brand({
			alerts: { robots: 1, lab: 0, accuracy: 3, total: 4 },
			connections: [{ key: "ga4", state: "error" }],
		}).risk;
		expect(risk.reasons).toEqual(["accuracy-errors", "robot-alerts", "connection-errors"]);
		expect(risk.level).toBe("high");
	});
});

describe("compareByRisk", () => {
	it("puts the riskiest brands first, then the steepest drop", () => {
		const rows = [
			brand({ brandId: "a", name: "Alpha" }),
			brand({ brandId: "c", name: "Gamma", visibilityDelta: -6 }),
			brand({ brandId: "d", name: "Delta", lastAnswerAt: null, visibilityDelta: -15 }),
			brand({ brandId: "e", name: "Epsilon", visibilityDelta: -8 }),
		];
		expect(rows.sort(compareByRisk).map((row) => row.brandId)).toEqual(["d", "e", "c", "a"]);
	});
});

describe("connectionStates", () => {
	it("lists only what the brand set up, with stale collectors told apart", () => {
		expect(connectionStates({}, NOW)).toEqual([]);
		expect(
			connectionStates(
				{
					ga4Property: "properties/1",
					ga4Status: "error",
					collectorConfigured: true,
					collectorLastEventAt: new Date("2026-11-01T00:00:00Z"),
					wordpressStatus: "connected",
					googleProperty: "sc-domain:b.example",
					googleStatus: null,
				},
				NOW,
			),
		).toEqual([
			{ key: "ga4", state: "error" },
			{ key: "collector", state: "stale" },
			{ key: "wordpress", state: "ok" },
			{ key: "search-console", state: "pending" },
		]);
	});
});
