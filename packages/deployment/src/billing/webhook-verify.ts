/**
 * Which signing secret verifies a delivery on /api/auth/stripe/webhook, in order:
 *   1. the secret stored (sealed) by the console when it created the endpoint, for the key's mode;
 *   2. the secret of the endpoint it replaced, for a few minutes after a rotation;
 *   3. STRIPE_WEBHOOK_SECRET, for an endpoint set up by hand.
 * @better-auth/stripe verifies with the client it was given, so this hands it a client whose
 * `webhooks.constructEventAsync` tries those secrets; the SDK still checks the signature on the raw body, in
 * constant time, within its five-minute tolerance.
 */

import {
	type CandidateSecret,
	recordWebhookDelivery,
	type StripeMode,
	storedWebhookSecrets,
	type WebhookSecretSource,
} from "@workspace/lib/billing/config-store";
import type Stripe from "stripe";

type EventVerifier = Pick<Stripe["webhooks"], "constructEventAsync">;
type Payload = Parameters<EventVerifier["constructEventAsync"]>[0];
type Header = Parameters<EventVerifier["constructEventAsync"]>[1];

export class NoWebhookSecretError extends Error {
	constructor() {
		super("No Stripe webhook signing secret: create the webhook from /admin/billing or set STRIPE_WEBHOOK_SECRET");
	}
}

export async function verifyWithCandidates(
	verifier: EventVerifier,
	payload: Payload,
	header: Header,
	candidates: readonly CandidateSecret[],
): Promise<{ event: Stripe.Event; source: WebhookSecretSource }> {
	if (candidates.length === 0) throw new NoWebhookSecretError();
	type Attempt = { ok: { event: Stripe.Event; source: WebhookSecretSource } } | { error: unknown };
	const attempt = await candidates.reduce<Promise<Attempt>>(
		async (previous, candidate) => {
			const prior = await previous;
			if ("ok" in prior) return prior;
			try {
				const event = await verifier.constructEventAsync(payload, header, candidate.secret);
				return { ok: { event, source: candidate.source } };
			} catch (error) {
				return { error };
			}
		},
		Promise.resolve({ error: null }),
	);
	if ("ok" in attempt) return attempt.ok;
	throw attempt.error;
}

export interface SecretSources {
	stored: (mode: StripeMode) => Promise<CandidateSecret[]>;
	env: () => string | undefined;
	record: (mode: StripeMode, event: { id: string; type: string }, source: WebhookSecretSource) => Promise<void>;
}

export const DEFAULT_SECRET_SOURCES: SecretSources = {
	stored: (mode) => storedWebhookSecrets(mode),
	env: () => process.env.STRIPE_WEBHOOK_SECRET,
	record: (mode, event, source) => recordWebhookDelivery(mode, event, source),
};

export async function candidateSecrets(mode: StripeMode, sources: SecretSources): Promise<CandidateSecret[]> {
	const stored = await sources.stored(mode).catch((error: unknown) => {
		// A database hiccup must not lock out the environment secret.
		console.error("[billing] stored webhook secret unavailable:", error instanceof Error ? error.message : error);
		return [];
	});
	const env = sources.env()?.trim();
	return env ? [...stored, { source: "env", secret: env }] : stored;
}

/**
 * The plugin only checks that a secret option is set before calling the client, so this stands in for it
 * when the secret lives in the database.
 */
export const STORED_SECRET_PLACEHOLDER = "stored-in-database";

export function withConfiguredWebhookSecrets(
	client: Stripe,
	mode: StripeMode,
	sources: SecretSources = DEFAULT_SECRET_SOURCES,
): Stripe {
	const base = client.webhooks;
	const webhooks = Object.create(base) as Stripe["webhooks"];
	webhooks.constructEventAsync = async (payload, header) => {
		const { event, source } = await verifyWithCandidates(base, payload, header, await candidateSecrets(mode, sources));
		await sources.record(mode, { id: event.id, type: event.type }, source).catch((error: unknown) => {
			console.error("[billing] could not note the webhook delivery:", error instanceof Error ? error.message : error);
		});
		return event;
	};
	// The plugin prefers the async method; the sync one cannot read the database, so it is refused outright.
	webhooks.constructEvent = () => {
		throw new Error("Use constructEventAsync: webhook secrets are read from the database");
	};
	const wrapped = Object.create(client) as Stripe;
	Object.defineProperty(wrapped, "webhooks", { value: webhooks });
	return wrapped;
}
