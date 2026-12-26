import { describe, expect, it, vi } from "vitest";
import { authorizeBillingAction, flagCompletedCheckout, flagRestoredCardOverPrepaid } from "./plugin";

const PREPAID_END = new Date("2027-12-01T00:00:00Z");

function deps(prepaid: Date | null, paymentInFlight = false) {
	return {
		prepaidRunning: async () => prepaid,
		paymentInFlight: async () => paymentInFlight,
		isAdmin: async () => true,
	};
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

	it("refuses a card checkout while a mobile money payment may still be confirmed", async () => {
		const upgrade = { userId: "u1", referenceId: "org1", action: "upgrade-subscription" };
		expect(await authorizeBillingAction(upgrade, deps(null, true))).toBe(false);
		expect(await authorizeBillingAction(upgrade, deps(null, false))).toBe(true);
		expect(
			await authorizeBillingAction({ userId: "u1", referenceId: "org1", action: "billing-portal" }, deps(null, true)),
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

describe("a Checkout session paid late", () => {
	function checkoutDeps(exists: boolean, prepaid: Date | null) {
		return {
			organizationExists: async () => exists,
			prepaidRunning: async () => prepaid,
			cancelSubscription: vi.fn(async () => undefined),
			record: vi.fn(async () => undefined),
			alert: vi.fn(async () => undefined),
		};
	}
	const event = { id: "evt_1" };
	const sub = { id: "sub_1" };

	it("cancels at once a subscription whose organization was erased, and tells the operator", async () => {
		const deps = checkoutDeps(false, null);
		expect(await flagCompletedCheckout("org_gone", event, sub, deps)).toBe("organization-erased");
		expect(deps.cancelSubscription).toHaveBeenCalledWith("sub_1");
		expect(deps.record).toHaveBeenCalledWith(
			expect.objectContaining({
				kind: "stripe_conflict",
				detail: expect.objectContaining({ reason: "organization-erased" }),
			}),
		);
		expect(deps.alert).toHaveBeenCalled();
	});

	it("tells the operator about a card taken over a running prepaid period, without cancelling it", async () => {
		const deps = checkoutDeps(true, PREPAID_END);
		expect(await flagCompletedCheckout("org1", event, sub, deps)).toBe("card-checkout-over-prepaid");
		expect(deps.cancelSubscription).not.toHaveBeenCalled();
		expect(deps.alert).toHaveBeenCalled();
	});

	it("does nothing for an ordinary checkout", async () => {
		const deps = checkoutDeps(true, null);
		expect(await flagCompletedCheckout("org1", event, sub, deps)).toBeNull();
		expect(deps.record).not.toHaveBeenCalled();
		expect(deps.alert).not.toHaveBeenCalled();
	});
});
