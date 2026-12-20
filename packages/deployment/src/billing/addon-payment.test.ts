import { PREMIUM_ADDON_LOOKUP_KEYS, stripePlanLookupKey } from "@workspace/config/plans";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => ({ quantities: [] as number[] }));

vi.mock("@workspace/lib/billing/catalog-prices", async (importOriginal) => ({
	...(await importOriginal<typeof import("@workspace/lib/billing/catalog-prices")>()),
	knownCatalogPrices: async () => new Map<string, string>(),
}));
vi.mock("@workspace/lib/db/db", () => ({
	db: {
		insert: () => ({
			values: (row: { premiumAddonQuantity: number }) => ({
				onConflictDoUpdate: async () => {
					saved.quantities.push(row.premiumAddonQuantity);
				},
			}),
		}),
	},
}));

const { AddonPaymentError, setPremiumAddonQuantity } = await import("./addon");

function fakeStripe(addonQuantity: number | null, failWith?: Error) {
	const calls: { method: string; params: Record<string, unknown> }[] = [];
	const items = [
		{
			id: "si_base",
			quantity: 1,
			price: { id: "price_base", lookup_key: stripePlanLookupKey("pro", "monthly"), recurring: { interval: "month" } },
		},
		...(addonQuantity === null
			? []
			: [
					{
						id: "si_addon",
						quantity: addonQuantity,
						price: { id: "price_addon", lookup_key: PREMIUM_ADDON_LOOKUP_KEYS.monthly },
					},
				]),
	];
	const record = async (method: string, params: Record<string, unknown>) => {
		calls.push({ method, params });
		if (failWith) throw failWith;
		return {};
	};
	const stripe = {
		subscriptions: { retrieve: async () => ({ id: "sub_1", items: { data: items } }) },
		subscriptionItems: {
			update: (_id: string, params: Record<string, unknown>) => record("update", params),
			create: (params: Record<string, unknown>) => record("create", params),
			del: (_id: string, params: Record<string, unknown>) => record("del", params),
		},
		prices: { list: async () => ({ data: [{ id: "price_addon" }] }) },
	};
	return { calls, stripe: stripe as unknown as Pick<Stripe, "subscriptions" | "subscriptionItems" | "prices"> };
}

const input = (quantity: number) => ({ stripeSubscriptionId: "sub_1", organizationId: "org_1", quantity });

function cardError(): Error {
	return Object.assign(new Error("Your card was declined."), { type: "StripeCardError" });
}

beforeEach(() => {
	saved.quantities = [];
});

describe("premium add-on payment", () => {
	it("charges a raise at once and refuses it if the payment fails", async () => {
		const { calls, stripe } = fakeStripe(5);
		await setPremiumAddonQuantity(input(700), stripe);
		expect(calls).toEqual([
			{
				method: "update",
				params: { quantity: 700, proration_behavior: "always_invoice", payment_behavior: "error_if_incomplete" },
			},
		]);
		expect(saved.quantities).toEqual([700]);
	});

	it("charges the first add-on item at once", async () => {
		const { calls, stripe } = fakeStripe(null);
		await setPremiumAddonQuantity(input(10), stripe);
		expect(calls[0]?.method).toBe("create");
		expect(calls[0]?.params).toMatchObject({
			proration_behavior: "always_invoice",
			payment_behavior: "error_if_incomplete",
		});
	});

	it("credits a cut on the next invoice", async () => {
		const { calls, stripe } = fakeStripe(10);
		await setPremiumAddonQuantity(input(4), stripe);
		expect(calls).toEqual([{ method: "update", params: { quantity: 4, proration_behavior: "create_prorations" } }]);
	});

	it("keeps the stored quantity when the card is declined", async () => {
		const { stripe } = fakeStripe(5, cardError());
		await expect(setPremiumAddonQuantity(input(700), stripe)).rejects.toBeInstanceOf(AddonPaymentError);
		expect(saved.quantities).toEqual([]);
	});
});
