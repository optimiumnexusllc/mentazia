import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it } from "vitest";
import { describeWatchItem } from "./describe";
import type { WatchItem } from "./watch";

const shift: WatchItem = {
	kind: "model-shift",
	key: "model-shift:google-ai-mode",
	subject: "google-ai-mode",
	direction: "up",
	severity: "medium",
	recentRate: 0.42,
	baselineRate: 0.2,
	z: 3.46,
	recentRuns: 120,
};

describe("a watch alert", () => {
	it("names the AI engine as people know it, not by its identifier", () => {
		const { title } = runWithLocale("fr", () => describeWatchItem(shift));
		expect(title).toBe("Hausse inhabituelle sur Google AI Mode");
	});

	it("writes decimals the French way for a French reader", () => {
		expect(runWithLocale("fr", () => describeWatchItem(shift)).explanation).toContain("écart de 3,5 écarts-types");
		expect(runWithLocale("en", () => describeWatchItem(shift)).explanation).toContain("3.5 standard deviations");
	});
});
