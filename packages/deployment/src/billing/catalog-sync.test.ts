import { PREMIUM_ADDON_LOOKUP_KEYS, stripePlanLookupKey } from "@workspace/config/plans";
import type { CatalogPriceRecord } from "@workspace/lib/billing/catalog-prices";
import { describe, expect, it } from "vitest";
import {
	type CatalogClient,
	type CatalogState,
	countSubscribers,
	desiredCatalog,
	executeCatalogSync,
	planFingerprint,
	readCatalogState,
} from "./catalog-sync";
import { FakeStripe } from "./fake-stripe.testkit";

const PRO_MONTHLY = stripePlanLookupKey("pro", "monthly");
/** The Pro plan per month in CFA francs, as set in currency.ts. */
const PRO_CFA = 149_000;
const ONE_DOLLAR = 100;
const BILLED_SUBSCRIPTIONS = 3;

function run(client: CatalogClient, state: CatalogState, attempt = "attempt-1", recorded: CatalogPriceRecord[] = []) {
	return executeCatalogSync(client, {
		mode: "test",
		state,
		attempt,
		record: async (records) => {
			recorded.push(...records);
		},
	});
}

async function synced(): Promise<FakeStripe> {
	const fake = new FakeStripe();
	const client = fake.asStripe<CatalogClient>();
	const state = await readCatalogState(client);
	const result = await run(client, state);
	expect(result.failed).toBeNull();
	fake.calls = [];
	return fake;
}

function priceOf(fake: FakeStripe, lookupKey: string) {
	const price = fake.prices.find((candidate) => candidate.lookup_key === lookupKey);
	if (!price) throw new Error(`no price ${lookupKey}`);
	return price;
}

describe("desired catalog", () => {
	it("prices every paid plan and the add-on in minor units, CFA francs whole", () => {
		const catalog = desiredCatalog();
		const pro = catalog.find((price) => price.lookupKey === PRO_MONTHLY);
		expect(pro?.interval).toBe("month");
		expect(Number.isInteger(pro?.amounts.usd)).toBe(true);
		expect(pro?.amounts.xof).toBe(PRO_CFA);
		expect(pro?.amounts.xaf).toBe(PRO_CFA);
		expect(catalog.map((price) => price.lookupKey)).toContain(PREMIUM_ADDON_LOOKUP_KEYS.annual);
		expect(new Set(catalog.map((price) => price.lookupKey)).size).toBe(catalog.length);
	});
});

describe("diff and plan", () => {
	it("on an empty account, creates each product once and every price", async () => {
		const fake = new FakeStripe();
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		const catalog = desiredCatalog();
		expect(state.rows.every((row) => row.status === "absent")).toBe(true);
		const products = state.actions.filter((action) => action.kind === "create-product");
		expect(products).toHaveLength(new Set(catalog.map((price) => price.productKey)).size);
		expect(state.actions.filter((action) => action.kind === "create-price")).toHaveLength(catalog.length);
		expect(state.actions.findIndex((action) => action.kind === "create-price")).toBeGreaterThan(
			state.actions.findLastIndex((action) => action.kind === "create-product"),
		);
	});

	it("finds nothing to do once synchronized", async () => {
		const fake = await synced();
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		expect(state.rows.every((row) => row.status === "ok")).toBe(true);
		expect(state.actions).toEqual([]);
	});

	it("replaces a price whose amount changed and says which price keeps its subscribers", async () => {
		const fake = await synced();
		const old = priceOf(fake, PRO_MONTHLY);
		old.unit_amount += ONE_DOLLAR;
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		const row = state.rows.find((candidate) => candidate.desired.lookupKey === PRO_MONTHLY);
		expect(row?.status).toBe("changed");
		expect(row?.cells.find((cell) => cell.currency === "usd")).toMatchObject({
			status: "amount",
			actual: old.unit_amount,
		});
		expect(state.actions).toEqual([
			expect.objectContaining({ kind: "create-price", lookupKey: PRO_MONTHLY, replaces: old.id }),
		]);
	});

	it("treats a different local amount as a change, never edits it in place", async () => {
		const fake = await synced();
		const price = priceOf(fake, PRO_MONTHLY);
		price.currency_options = { ...price.currency_options, xof: { unit_amount: 1 } };
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		expect(state.actions.map((action) => action.kind)).toEqual(["create-price"]);
	});

	it("adds a missing currency to the existing price", async () => {
		const fake = await synced();
		const price = priceOf(fake, PRO_MONTHLY);
		const { xaf: _dropped, ...rest } = price.currency_options;
		price.currency_options = rest;
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		const row = state.rows.find((candidate) => candidate.desired.lookupKey === PRO_MONTHLY);
		expect(row?.status).toBe("currencies");
		expect(state.actions).toEqual([
			expect.objectContaining({
				kind: "add-currencies",
				priceId: price.id,
				amounts: expect.objectContaining({ xaf: PRO_CFA }),
			}),
		]);
	});

	it("reactivates an archived price and an archived product", async () => {
		const fake = await synced();
		const price = priceOf(fake, PRO_MONTHLY);
		price.active = false;
		const product = fake.products.find((candidate) => candidate.id === price.product);
		if (product) product.active = false;
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		expect(state.rows.find((row) => row.desired.lookupKey === PRO_MONTHLY)?.problems).toEqual(
			expect.arrayContaining(["archived", "product-archived"]),
		);
		expect(state.actions.map((action) => action.kind).sort()).toEqual(["reactivate-price", "reactivate-product"]);
	});

	it("replaces a price billed on the wrong interval", async () => {
		const fake = await synced();
		priceOf(fake, PRO_MONTHLY).recurring = { interval: "year" };
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		expect(state.rows.find((row) => row.desired.lookupKey === PRO_MONTHLY)?.problems).toContain("interval");
		expect(state.actions[0]).toMatchObject({ kind: "create-price", lookupKey: PRO_MONTHLY });
	});

	it("fingerprints the plan, not the moment", async () => {
		const fake = await synced();
		priceOf(fake, PRO_MONTHLY).unit_amount = 1;
		const first = await readCatalogState(fake.asStripe<CatalogClient>());
		const second = await readCatalogState(fake.asStripe<CatalogClient>());
		expect(planFingerprint("test", first.actions)).toBe(planFingerprint("test", second.actions));
		expect(planFingerprint("live", first.actions)).not.toBe(planFingerprint("test", first.actions));
	});
});

describe("execution", () => {
	it("moves the lookup key to the new price with an idempotency key, and the old price keeps its id", async () => {
		const fake = await synced();
		const old = priceOf(fake, PRO_MONTHLY);
		old.unit_amount = 1;
		const client = fake.asStripe<CatalogClient>();
		const state = await readCatalogState(client);
		const result = await run(client, state);
		expect(result.failed).toBeNull();
		const [create] = fake.callsTo("prices.create");
		expect(create?.params).toMatchObject({ lookup_key: PRO_MONTHLY, transfer_lookup_key: true, currency: "usd" });
		// "mentazia-sync-" then 24 hex digits: matches "mentazia-sync-0123456789abcdef01234567", not "mentazia-sync-x".
		// Try it: https://regex101.com/?regex=%5Ementazia-sync-%5B0-9a-f%5D%7B24%7D%24&testString=mentazia-sync-0123456789abcdef01234567
		expect(create?.idempotencyKey).toMatch(/^mentazia-sync-[0-9a-f]{24}$/);
		expect(priceOf(fake, PRO_MONTHLY).id).not.toBe(old.id);
		expect(fake.prices.find((price) => price.id === old.id)?.lookup_key).toBeNull();
	});

	it("creates nothing twice when the same plan runs twice", async () => {
		const fake = new FakeStripe();
		const client = fake.asStripe<CatalogClient>();
		const state = await readCatalogState(client);
		await run(client, state, "click-1");
		await run(client, state, "click-1");
		expect(fake.products).toHaveLength(new Set(desiredCatalog().map((price) => price.productKey)).size);
		expect(fake.prices).toHaveLength(desiredCatalog().length);
	});

	it("stops at the first failure and reports what was done", async () => {
		const fake = new FakeStripe();
		const client = fake.asStripe<CatalogClient>();
		const state = await readCatalogState(client);
		fake.failOn = "prices.create";
		const result = await run(client, state);
		expect(result.failed?.action?.kind).toBe("create-price");
		expect(result.done.every((step) => step.action.kind === "create-product")).toBe(true);
		expect(fake.callsTo("prices.create")).toHaveLength(1);
	});
});

describe("recognition of replaced prices", () => {
	it("tags and records the old price before its lookup key moves, and tags the new one", async () => {
		const fake = await synced();
		const old = priceOf(fake, PRO_MONTHLY);
		old.metadata = {};
		old.unit_amount += ONE_DOLLAR;
		const client = fake.asStripe<CatalogClient>();
		const state = await readCatalogState(client);
		expect(state.actions.map((action) => action.kind)).toEqual(["tag-price", "create-price"]);
		const recorded: CatalogPriceRecord[] = [];
		const result = await run(client, state, "attempt-1", recorded);
		expect(result.failed).toBeNull();
		expect(recorded).toContainEqual({ stripePriceId: old.id, priceKey: PRO_MONTHLY, livemode: false });
		const replaced = fake.prices.find((price) => price.id === old.id);
		expect(replaced).toMatchObject({ lookup_key: null, metadata: { elmo_price_key: PRO_MONTHLY } });
		const current = priceOf(fake, PRO_MONTHLY);
		expect(current.metadata).toEqual({ elmo_price_key: PRO_MONTHLY });
		expect(recorded).toContainEqual({ stripePriceId: current.id, priceKey: PRO_MONTHLY, livemode: false });
	});

	it("finds prices whose lookup key moved before metadata existed, from their product and interval", async () => {
		const fake = await synced();
		const addon = priceOf(fake, PREMIUM_ADDON_LOOKUP_KEYS.annual);
		fake.prices.push({ ...addon, id: "price_legacy_addon", lookup_key: null, metadata: {}, active: false });
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		expect(state.known).toContainEqual({
			stripePriceId: "price_legacy_addon",
			priceKey: PREMIUM_ADDON_LOOKUP_KEYS.annual,
			livemode: false,
		});
	});

	it("changes nothing in Stripe when the prices cannot be recorded", async () => {
		const fake = await synced();
		priceOf(fake, PRO_MONTHLY).unit_amount += ONE_DOLLAR;
		const client = fake.asStripe<CatalogClient>();
		const state = await readCatalogState(client);
		fake.calls = [];
		const result = await executeCatalogSync(client, {
			mode: "test",
			state,
			attempt: "a",
			record: async () => {
				throw new Error("database down");
			},
		});
		expect(result.failed?.message).toContain("database down");
		expect(fake.calls.filter((call) => /create|update/.test(call.method))).toEqual([]);
	});

	it("runs a new click again rather than replaying the previous one's answer", async () => {
		const fake = new FakeStripe();
		const client = fake.asStripe<CatalogClient>();
		const state = await readCatalogState(client);
		await run(client, state, "click-1");
		fake.prices = [];
		await run(client, await readCatalogState(client), "click-2");
		expect(fake.prices).toHaveLength(desiredCatalog().length);
	});
});

describe("subscribers left on a replaced price", () => {
	it("counts subscriptions still billed, not ended ones", async () => {
		const fake = new FakeStripe();
		fake.subscriptionsByPrice.set("price_old", [
			{ status: "active" },
			{ status: "past_due" },
			{ status: "trialing" },
			{ status: "canceled" },
			{ status: "incomplete_expired" },
		]);
		expect(await countSubscribers(fake.asStripe<CatalogClient>(), "price_old")).toEqual({
			count: BILLED_SUBSCRIPTIONS,
			capped: false,
		});
	});
});

describe("customer portal proration", () => {
	it("makes the default portal invoice a plan change at once, then finds nothing left", async () => {
		const fake = await synced();
		fake.portal = { id: "bpc_dash", proration_behavior: "none" };
		const client = fake.asStripe<CatalogClient>();
		const state = await readCatalogState(client);
		expect(state.portal).toEqual({ status: "proration", configurationId: "bpc_dash", proration: "none" });
		expect(state.actions).toEqual([{ kind: "portal-proration", configurationId: "bpc_dash" }]);
		expect((await run(client, state)).failed).toBeNull();
		expect(fake.callsTo("billingPortal.configurations.update")[0]?.params).toMatchObject({
			id: "bpc_dash",
			features: { subscription_update: { proration_behavior: "always_invoice" } },
		});
		const after = await readCatalogState(client);
		expect(after.portal.status).toBe("ok");
		expect(after.actions).toEqual([]);
	});

	it("reports a portal never saved in the dashboard, which no API step can fix", async () => {
		const fake = await synced();
		fake.portal = null;
		const state = await readCatalogState(fake.asStripe<CatalogClient>());
		expect(state.portal).toEqual({ status: "missing" });
		expect(state.actions).toEqual([]);
	});
});
