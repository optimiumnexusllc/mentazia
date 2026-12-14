/**
 * A real better-auth instance with the @better-auth/stripe webhook, on an in-memory adapter, so tests in other
 * packages can post signed events to /api/auth/stripe/webhook and watch what `onEvent` does.
 */

import { stripe } from "@better-auth/stripe";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import Stripe from "stripe";

const WEBHOOK_PATH = "http://localhost:3132/api/auth/stripe/webhook";

export function webhookHarness(onEvent: (event: Stripe.Event) => Promise<void>) {
	const secret = "whsec_harness_secret";
	const client = new Stripe("sk_test_harness");
	const auth = betterAuth({
		baseURL: "http://localhost:3132",
		secret: "harness-secret-harness-secret-harness",
		database: memoryAdapter({ user: [], session: [], account: [], verification: [], subscription: [] }),
		plugins: [stripe({ stripeClient: client, stripeWebhookSecret: secret, onEvent })],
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

	return {
		/** Posts the event signed with the webhook secret, as Stripe would. */
		send(event: object): Promise<Response> {
			const payload = JSON.stringify(event);
			return post(payload, client.webhooks.generateTestHeaderString({ payload, secret }));
		},
		sendWithSignature: post,
	};
}
