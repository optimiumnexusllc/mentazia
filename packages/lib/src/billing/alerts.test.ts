import { describe, expect, it } from "vitest";
import { alertConfig, alertsFor } from "./alerts";

const NOW = new Date("2026-12-14T12:00:00Z");
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const config = { burstThreshold: 3, burstHours: 24 };
const quiet = {
	disputes: [],
	failedInvoices: [],
	lastBurstAlertAt: null,
	lastWebhookAt: NOW,
	runningSubscriptions: 4,
	overdueRenewals: 0,
	conflicts: [],
};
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

	it("raises one alert per payment that waits for a decision, keyed on it", () => {
		const conflict = {
			id: "mm:pay_1",
			source: "mobile-money" as const,
			reason: "organization_erased",
			organizationId: null,
			reference: "MTZ-1",
			amount: 15000,
			currency: "XOF",
			at: NOW.toISOString(),
		};
		const alerts = alertsFor({ ...quiet, conflicts: [conflict] }, config, NOW);
		expect(alerts).toEqual([{ kind: "payment-conflict", key: "payment-conflict:mm:pay_1", conflict }]);
	});

	it("raises one alert per open dispute, keyed on the dispute", () => {
		const alerts = alertsFor({ ...quiet, disputes: [dispute] }, config, NOW);
		expect(alerts.map((alert) => alert.key)).toEqual(["dispute:dp_1"]);
	});

	it("counts each failing invoice once, however many attempts failed", () => {
		expect(alertsFor({ ...quiet, failedInvoices: ["in_1", "in_2"] }, config, NOW)).toEqual([]);
		const alerts = alertsFor({ ...quiet, failedInvoices: ["in_1", "in_2", "in_3"] }, config, NOW);
		expect(alerts).toMatchObject([{ kind: "failed-burst", key: "failed-burst:in_1", failures: 3 }]);
	});

	it("reports a lasting burst once per window counted from the last alert, not from a fixed clock", () => {
		const failing = { ...quiet, failedInvoices: ["in_1", "in_2", "in_3", "in_4"] };
		const sentAnHourAgo = new Date(NOW.getTime() - HOUR_MS);
		expect(alertsFor({ ...failing, lastBurstAlertAt: sentAnHourAgo }, config, NOW)).toEqual([]);
		const sentTwoDaysAgo = new Date(NOW.getTime() - 2 * DAY_MS);
		expect(alertsFor({ ...failing, lastBurstAlertAt: sentTwoDaysAgo }, config, NOW)).toHaveLength(1);
	});

	it("reports a silent webhook when renewals are overdue, not after mere quiet days", () => {
		const silentSince = new Date(NOW.getTime() - 8 * DAY_MS);
		expect(alertsFor({ ...quiet, lastWebhookAt: silentSince }, config, NOW)).toEqual([]);
		const silent = alertsFor(
			{ ...quiet, lastWebhookAt: new Date(NOW.getTime() - 2 * DAY_MS), overdueRenewals: 2 },
			config,
			NOW,
		);
		expect(silent).toMatchObject([{ kind: "silence", overdueRenewals: 2, quietDays: 2 }]);
		expect(alertsFor({ ...quiet, lastWebhookAt: null, overdueRenewals: 1 }, config, NOW)[0]).toMatchObject({
			key: "silence:never",
			quietDays: null,
		});
	});

	it("reads its thresholds from the environment with safe defaults", () => {
		expect(alertConfig({})).toEqual(config);
		expect(alertConfig({ BILLING_FAILED_BURST_HOURS: "6", BILLING_FAILED_BURST_THRESHOLD: "abc" })).toEqual({
			burstHours: 6,
			burstThreshold: 3,
		});
	});
});
