import { describe, expect, it, vi } from "vitest";
import { billingAlertEmail, onStripeEvent, stripeMode } from "./tracking";

const event = (type: string) => ({
	id: "evt_1",
	type,
	created: 1_765_000_000,
	livemode: false,
	data: { object: { object: "invoice", id: "in_1" } },
});

const tracked = (inserted: boolean) => ({
	inserted,
	id: "row",
	type: "x",
	status: "processed" as const,
	organizationId: null,
});

describe("onStripeEvent", () => {
	it("never throws when the journal fails, so Stripe gets its 200", async () => {
		const log = vi.fn();
		await expect(
			onStripeEvent(event("invoice.paid"), { track: () => Promise.reject(new Error("db down")), log }),
		).resolves.toBeUndefined();
		expect(log).toHaveBeenCalledWith(expect.stringContaining("evt_1"), expect.any(Error));
	});

	it("checks alerts for a new dispute but not for a replayed one", async () => {
		const alert = vi.fn(() => Promise.resolve());
		await onStripeEvent(event("charge.dispute.created"), { track: async () => tracked(true), alert });
		await onStripeEvent(event("charge.dispute.created"), { track: async () => tracked(false), alert });
		await onStripeEvent(event("invoice.paid"), { track: async () => tracked(true), alert });
		expect(alert).toHaveBeenCalledTimes(1);
	});

	it("swallows a failing alert check too", async () => {
		const log = vi.fn();
		await onStripeEvent(event("invoice.payment_failed"), {
			track: async () => tracked(true),
			alert: () => Promise.reject(new Error("resend down")),
			log,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(log).toHaveBeenCalledWith("[billing] alert check failed:", expect.any(Error));
	});
});

describe("stripeMode", () => {
	it("tells test from live by the key's prefix only", () => {
		expect(stripeMode("sk_test_abcdefgh")).toBe("test");
		expect(stripeMode("rk_live_abcdefgh")).toBe("live");
		expect(stripeMode("sk_live_abcdefgh")).toBe("live");
		expect(stripeMode("")).toBeNull();
	});

	it("does not take a key it does not recognize for a test key", () => {
		expect(stripeMode("pk_live_abcdefgh")).toBeNull();
		expect(stripeMode("sk_typo")).toBeNull();
	});
});

describe("billingAlertEmail", () => {
	it("escapes the organization name and gives the response deadline", () => {
		const content = billingAlertEmail({
			kind: "dispute",
			key: "dispute:dp_1",
			dispute: {
				disputeId: "dp_1",
				status: "needs_response",
				reason: "fraudulent",
				dueBy: "2026-12-20T00:00:00Z",
				amount: 15_000,
				currency: "xof",
				organizationId: "org_1",
				organizationName: "<script>Acme</script>",
				livemode: true,
				updatedAt: "2026-12-14T00:00:00Z",
			},
		});
		expect(content.html).not.toContain("<script>");
		expect(content.html).toContain("&lt;script&gt;");
		expect(content.text).toContain("20 décembre 2026");
		expect(content.subject).toContain("FCFA");
	});

	it("tells the operator what to do with a payment that granted nothing", () => {
		const content = billingAlertEmail({
			kind: "payment-conflict",
			key: "payment-conflict:mm:pay_1",
			conflict: {
				id: "mm:pay_1",
				source: "mobile-money",
				reason: "organization_erased",
				organizationId: null,
				reference: "MTZ-REF",
				amount: 15_000,
				currency: "XOF",
				at: "2026-12-14T00:00:00Z",
			},
		});
		expect(content.text).toContain("MTZ-REF (15000 XOF)");
		expect(content.text).toMatch(/Remboursez-le/);
		expect(content.text).toContain("effacée");
	});
});
