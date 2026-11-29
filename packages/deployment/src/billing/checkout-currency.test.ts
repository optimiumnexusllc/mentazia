import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkoutCurrency, chosenCurrency, clearPriceCurrencyCache, priceCurrencies } from "./checkout-currency";

function fakeStripe(price: { currency: string; currency_options?: Record<string, unknown> } | null) {
	const list = vi.fn(async () => ({ data: price ? [price] : [] }));
	const retrieve = vi.fn(async () => price);
	return { stripe: { prices: { list, retrieve } } as never, list, retrieve };
}

beforeEach(() => clearPriceCurrencyCache());

describe("chosenCurrency", () => {
	it("reads only a valid currency cookie", () => {
		expect(chosenCurrency("a=1; mentazia_currency=xof; b=2")).toBe("xof");
		expect(chosenCurrency("mentazia_currency=gbp")).toBeNull();
		expect(chosenCurrency(null)).toBeNull();
	});
});

describe("checkoutCurrency", () => {
	it("honors a choice the price supports", async () => {
		const { stripe } = fakeStripe({ currency: "usd", currency_options: { eur: {}, xof: {} } });
		expect(await checkoutCurrency(stripe, "mentazia_currency=xof", { lookupKey: "pro_monthly" })).toBe("xof");
	});

	it("leaves Checkout to decide when the price lacks the currency or nothing was chosen", async () => {
		const { stripe } = fakeStripe({ currency: "usd" });
		expect(await checkoutCurrency(stripe, "mentazia_currency=xaf", { lookupKey: "pro_monthly" })).toBeNull();
		expect(await checkoutCurrency(stripe, "", { lookupKey: "pro_monthly" })).toBeNull();
	});

	it("never blocks checkout on a Stripe error", async () => {
		const stripe = { prices: { list: async () => Promise.reject(new Error("down")) } } as never;
		expect(await checkoutCurrency(stripe, "mentazia_currency=eur", { lookupKey: "x" })).toBeNull();
	});

	it("caches each price's currencies", async () => {
		const { stripe, list } = fakeStripe({ currency: "usd", currency_options: { eur: {} } });
		await priceCurrencies(stripe, { lookupKey: "k" }, 1000);
		await priceCurrencies(stripe, { lookupKey: "k" }, 2000);
		expect(list).toHaveBeenCalledTimes(1);
		expect([...(await priceCurrencies(stripe, { lookupKey: "k" }, 1000 + 11 * 60_000))]).toEqual(["usd", "eur"]);
		expect(list).toHaveBeenCalledTimes(2);
	});
});
