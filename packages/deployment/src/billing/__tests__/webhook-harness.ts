/**
 * A real better-auth instance with the @better-auth/stripe webhook, on an in-memory adapter, so tests in other
 * packages can post signed events to /api/auth/stripe/webhook and watch what `onEvent` does.
 */

import { stripe } from "@better-auth/stripe";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import Stripe from "stripe";

const WEBHOOK_PATH = "http://localhost:3132/api/auth/stripe/webhook";
const HARNESS_SECRET = "whsec_harness_secret";

type StripeOptions = Parameters<typeof stripe>[0];

export interface HarnessOptions {
	/** Wraps the client the plugin verifies with, e.g. withConfiguredWebhookSecrets. */
	wrapClient?: (client: Stripe) => Stripe;
	/** The secret the plugin is configured with; the client wrapper may ignore it. */
	webhookSecret?: string;
	subscription?: StripeOptions["subscription"];
	/** Rows of better-auth's subscription table at the start. */
	subscriptions?: Record<string, unknown>[];
}

export function webhookHarness(onEvent: (event: Stripe.Event) => Promise<void>, options: HarnessOptions = {}) {
	const client = new Stripe("sk_test_harness");
	const tables: Record<string, Record<string, unknown>[]> = {
		user: [],
		session: [],
		account: [],
		verification: [],
		subscription: [...(options.subscriptions ?? [])],
	};
	const auth = betterAuth({
		baseURL: "http://localhost:3132",
		secret: "harness-secret-harness-secret-harness",
		database: memoryAdapter(tables),
		plugins: [
			stripe({
				stripeClient: options.wrapClient ? options.wrapClient(client) : client,
				stripeWebhookSecret: options.webhookSecret ?? HARNESS_SECRET,
				onEvent,
				...(options.subscription ? { subscription: options.subscription } : {}),
			}),
		],
	});

	async function post(payload: string, signature: string): Promise<Response> {
		return auth.handler(
			new Request(WEBHOOK_PATH, {
				method: "POST",
				headers: { "stripe-signature": signature, "content-type": "application/json" },
				body: payload,
			}),
		);
	}

	function signFor(payload: string, secret: string): string {
		return client.webhooks.generateTestHeaderString({ payload, secret });
	}

	return {
		/** Posts the event signed with the webhook secret, as Stripe would. */
		send(event: object, secret = HARNESS_SECRET): Promise<Response> {
			const payload = JSON.stringify(event);
			return post(payload, signFor(payload, secret));
		},
		sendWithSignature: post,
		/** better-auth's subscription table, as the webhook left it. */
		subscriptions: () => tables.subscription ?? [],
	};
}
