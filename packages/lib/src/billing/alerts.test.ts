import { describe, expect, it } from "vitest";
import { alertConfig, alertsFor } from "./alerts";

const NOW = new Date("2026-12-14T12:00:00Z");
const config = { burstThreshold: 3, burstHours: 24, silenceDays: 7 };
const quiet = { disputes: [], recentFailures: 0, lastWebhookAt: NOW, runningSubscriptions: 4, overdueRenewals: 0 };
const dispute = {
	disputeId: "dp_1",
	status: "needs_response",
	reason: "fraudulent",
	dueBy: "2026-12-20T00:00:00Z",
	amount: 9900,
	currency: "eur",
	organizationId: null,
	organizationName: null,
	livemode: false,
	updatedAt: NOW.toISOString(),
};

describe("alertsFor", () => {
	it("calls for nothing when payments flow normally", () => {
		expect(alertsFor(quiet, config, NOW)).toEqual([]);
	});

	it("raises one alert per open dispute, keyed on the dispute", () => {
		const alerts = alertsFor({ ...quiet, disputes: [dispute] }, config, NOW);
		expect(alerts.map((alert) => alert.key)).toEqual(["dispute:dp_1"]);
	});

	it("raises a burst alert from the threshold on, once per window", () => {
		expect(alertsFor({ ...quiet, recentFailures: 2 }, config, NOW)).toEqual([]);
		const first = alertsFor({ ...quiet, recentFailures: 3 }, config, NOW);
		const later = alertsFor({ ...quiet, recentFailures: 5 }, config, new Date(NOW.getTime() + 3_600_000));
		expect(first).toHaveLength(1);
		expect(later[0]?.key).toBe(first[0]?.key);
	});

	it("reports a silent webhook only while subscriptions are running", () => {
		const silentSince = new Date(NOW.getTime() - 8 * 86_400_000);
		const silent = alertsFor({ ...quiet, lastWebhookAt: silentSince, overdueRenewals: 2 }, config, NOW);
		expect(silent).toMatchObject([
			{ kind: "silence", key: `silence:${silentSince.toISOString()}`, overdueRenewals: 2 },
		]);
		expect(alertsFor({ ...quiet, lastWebhookAt: silentSince, runningSubscriptions: 0 }, config, NOW)).toEqual([]);
		expect(alertsFor({ ...quiet, lastWebhookAt: null }, config, NOW)[0]?.key).toBe("silence:never");
		expect(alertsFor({ ...quiet, lastWebhookAt: new Date(NOW.getTime() - 86_400_000) }, config, NOW)).toEqual([]);
	});

	it("reads its thresholds from the environment with safe defaults", () => {
		expect(alertConfig({})).toEqual(config);
		expect(alertConfig({ BILLING_SILENCE_DAYS: "2", BILLING_FAILED_BURST_THRESHOLD: "abc" })).toMatchObject({
			silenceDays: 2,
			burstThreshold: 3,
		});
	});
});
