import { describe, expect, it, vi } from "vitest";
import { authorizeBillingAction, flagRestoredCardOverPrepaid } from "./plugin";

const PREPAID_END = new Date("2027-12-01T00:00:00Z");

function deps(prepaid: Date | null) {
	return { prepaidRunning: async () => prepaid, isAdmin: async () => true };
}

describe("card actions while a prepaid period is paid for", () => {
	it("refuses to undo the card's cancellation when a prepaid period follows it", async () => {
		const input = { userId: "u1", referenceId: "org1", action: "restore-subscription" };
		expect(await authorizeBillingAction(input, deps(PREPAID_END))).toBe(false);
		expect(await authorizeBillingAction(input, deps(null))).toBe(true);
	});

	it("still refuses a new card checkout and allows the rest to admins", async () => {
		expect(
			await authorizeBillingAction(
				{ userId: "u1", referenceId: "org1", action: "upgrade-subscription" },
				deps(PREPAID_END),
			),
		).toBe(false);
		expect(
			await authorizeBillingAction({ userId: "u1", referenceId: "org1", action: "billing-portal" }, deps(PREPAID_END)),
		).toBe(true);
	});

	it("tells the operator when the portal undid the cancellation anyway", async () => {
		const record = vi.fn(async () => undefined);
		const event = { id: "evt_1", data: { previous_attributes: { cancel_at_period_end: true } } };
		const restored = { id: "sub_1", cancel_at_period_end: false };
		expect(
			await flagRestoredCardOverPrepaid("org1", event, restored, { prepaidRunning: async () => PREPAID_END, record }),
		).toBe(true);
		expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: "stripe_conflict", organizationId: "org1" }));

		const noPrepaid = vi.fn(async () => undefined);
		expect(
			await flagRestoredCardOverPrepaid("org1", event, restored, {
				prepaidRunning: async () => null,
				record: noPrepaid,
			}),
		).toBe(false);
		const stillCancelling = { id: "sub_1", cancel_at_period_end: true };
		expect(
			await flagRestoredCardOverPrepaid("org1", event, stillCancelling, {
				prepaidRunning: async () => PREPAID_END,
				record: noPrepaid,
			}),
		).toBe(false);
		expect(noPrepaid).not.toHaveBeenCalled();
	});
});
