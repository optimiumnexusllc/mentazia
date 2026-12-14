import { PREMIUM_ADDON_LOOKUP_KEYS, stripePlanLookupKey } from "@workspace/config/plans";
import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { webhookHarness } from "./__tests__/webhook-harness";
import { extractPremiumAddonQuantity, isPremiumAddonItem } from "./addon";
import { buildStripePlans } from "./plugin";
import { withConfiguredWebhookSecrets } from "./webhook-verify";

const PRO_MONTHLY = stripePlanLookupKey("pro", "monthly");
const ADDON_MONTHLY = PREMIUM_ADDON_LOOKUP_KEYS.monthly;
const MS_PER_SECOND = 1000;
const SECONDS_PER_DAY = 86_400;
const DAYS_PER_MONTH = 30;
const NOW = Math.floor(Date.now() / MS_PER_SECOND);
const MONTH = DAYS_PER_MONTH * SECONDS_PER_DAY;
const A_MINUTE = 60;
const ADDON_SLOTS = 7;
const PAID_PLANS = 5;
const OK = 200;
const BAD_REQUEST = 400;

/** The prices a subscriber kept after a price change moved both lookup keys to newer prices. */
const OLD_PLAN_PRICE = "price_pro_2025";
const OLD_ADDON_PRICE = "price_addon_2025";
const known = new Map([
	[OLD_PLAN_PRICE, PRO_MONTHLY],
	[OLD_ADDON_PRICE, ADDON_MONTHLY],
]);

function item(id: string, price: Record<string, unknown>, quantity = 1) {
	return {
		id,
		object: "subscription_item",
		quantity,
		current_period_start: NOW - MONTH,
		current_period_end: NOW + A_MINUTE,
		price: { object: "price", recurring: { interval: "month" }, metadata: {}, lookup_key: null, ...price },
	};
}

function updated(status: string, previous: string) {
	return {
		id: `evt_${status}`,
		object: "event",
		type: "customer.subscription.updated",
		created: NOW,
		livemode: false,
		api_version: Stripe.API_VERSION,
		data: {
			object: {
				id: "sub_1",
				object: "subscription",
				customer: "cus_1",
				status,
				cancel_at_period_end: false,
				cancel_at: null,
				canceled_at: null,
				ended_at: null,
				metadata: {},
				items: {
					object: "list",
					data: [
						item("si_plan", { id: OLD_PLAN_PRICE }),
						item("si_addon", { id: OLD_ADDON_PRICE, metadata: { elmo_price_key: ADDON_MONTHLY } }, ADDON_SLOTS),
					],
				},
			},
			previous_attributes: { status: previous },
		},
	};
}

describe("a subscriber on prices replaced since they subscribed", () => {
	it("still has the webhook write their unpaid status, with plan and add-on items both present", async () => {
		const onSubscriptionUpdate = vi.fn(async () => {});
		const harness = webhookHarness(async () => {}, {
			subscription: { enabled: true, plans: () => buildStripePlans(async () => known), onSubscriptionUpdate },
			subscriptions: [
				{
					id: "s_1",
					plan: "pro",
					referenceId: "u_1",
					stripeCustomerId: "cus_1",
					stripeSubscriptionId: "sub_1",
					status: "active",
				},
			],
		});
		const response = await harness.send(updated("past_due", "active"));
		expect(response.status).toBe(OK);
		expect(harness.subscriptions()[0]).toMatchObject({ status: "past_due", plan: "pro" });
		expect(onSubscriptionUpdate).toHaveBeenCalledOnce();

		await harness.send(updated("unpaid", "past_due"));
		expect(harness.subscriptions()[0]).toMatchObject({ status: "unpaid" });
	});

	it("is ignored without the recorded prices, which is what a lookup-key-only setup did", async () => {
		const harness = webhookHarness(async () => {}, {
			subscription: { enabled: true, plans: () => buildStripePlans(async () => new Map()) },
			subscriptions: [
				{
					id: "s_1",
					plan: "pro",
					referenceId: "u_1",
					stripeCustomerId: "cus_1",
					stripeSubscriptionId: "sub_1",
					status: "active",
				},
			],
		});
		await harness.send(updated("past_due", "active"));
		expect(harness.subscriptions()[0]).toMatchObject({ status: "active" });
	});

	it("keeps the add-on quantity they pay for, by metadata or by recorded id", () => {
		const items = updated("active", "past_due").data.object.items.data;
		expect(extractPremiumAddonQuantity(items, new Map())).toBe(ADDON_SLOTS);
		const untagged = items.map((entry) => ({ ...entry, price: { ...entry.price, metadata: {} } }));
		expect(extractPremiumAddonQuantity(untagged, new Map())).toBe(0);
		expect(extractPremiumAddonQuantity(untagged, known)).toBe(ADDON_SLOTS);
		expect(isPremiumAddonItem(untagged[0] as (typeof untagged)[number], known)).toBe(false);
	});

	it("puts the current plans first, so checkout still uses the lookup keys", async () => {
		const plans = await buildStripePlans(async () => known);
		expect(plans.find((plan) => plan.name === "pro")).toMatchObject({ lookupKey: PRO_MONTHLY });
		expect(plans).toContainEqual({ name: "pro", priceId: OLD_PLAN_PRICE });
		expect(plans.some((plan) => plan.priceId === OLD_ADDON_PRICE)).toBe(false);
		expect((await buildStripePlans(async () => Promise.reject(new Error("db down")))).length).toBe(PAID_PLANS);
	});
});

describe("the plugin's webhook route with the console's secrets", () => {
	const signer = new Stripe("sk_test_placeholder0000");
	const event = { id: "evt_route", object: "event", type: "invoice.paid", created: NOW, data: { object: {} } };

	function harnessWith(envAccepted: boolean, mode: () => "test" | "live" | null = () => "test") {
		const onEvent = vi.fn(async () => {});
		const harness = webhookHarness(onEvent, {
			webhookSecret: "stored-in-database",
			wrapClient: (client) =>
				withConfiguredWebhookSecrets(client, mode, {
					stored: async () => ({ secrets: [{ source: "stored", secret: "whsec_stored" }], envAccepted }),
					env: () => "whsec_env",
					record: async () => {},
				}),
		});
		return { harness, onEvent };
	}

	it("accepts a delivery signed with the stored secret through the real route", async () => {
		const { harness, onEvent } = harnessWith(false);
		expect((await harness.send(event, "whsec_stored")).status).toBe(OK);
		expect(onEvent).toHaveBeenCalledOnce();
	});

	it("refuses STRIPE_WEBHOOK_SECRET once the stored secret is established, and the placeholder secret", async () => {
		const { harness, onEvent } = harnessWith(false);
		expect((await harness.send(event, "whsec_env")).status).toBe(BAD_REQUEST);
		expect((await harness.send(event, "stored-in-database")).status).toBe(BAD_REQUEST);
		expect(onEvent).not.toHaveBeenCalled();
		const grace = harnessWith(true);
		expect((await grace.harness.send(event, "whsec_env")).status).toBe(OK);
	});

	it("refuses every delivery when the server key is not a Stripe secret key", async () => {
		const { harness, onEvent } = harnessWith(true, () => null);
		const payload = JSON.stringify(event);
		const response = await harness.sendWithSignature(
			payload,
			signer.webhooks.generateTestHeaderString({ payload, secret: "whsec_stored" }),
		);
		expect(response.status).toBe(BAD_REQUEST);
		expect(onEvent).not.toHaveBeenCalled();
	});
});
