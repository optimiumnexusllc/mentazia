import type { CandidateSecret } from "@workspace/lib/billing/config-store";
import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { guardBillingAction, LIVE_CONFIRMATION } from "./config-guard";
import { stripeKeyInfo } from "./stripe-key";
import {
	NoStripeKeyError,
	NoWebhookSecretError,
	type SecretSources,
	withConfiguredWebhookSecrets,
} from "./webhook-verify";

const stripe = new Stripe("sk_test_placeholder0000");
const payload = JSON.stringify({
	id: "evt_1",
	object: "event",
	type: "customer.subscription.updated",
	data: { object: {} },
});

function signed(secret: string): string {
	return stripe.webhooks.generateTestHeaderString({ payload, secret });
}

function sources(
	stored: CandidateSecret[],
	env?: string,
	envAccepted = true,
): SecretSources & { record: ReturnType<typeof vi.fn> } {
	return { stored: async () => ({ secrets: stored, envAccepted }), env: () => env, record: vi.fn(async () => {}) };
}

describe("webhook secret priority", () => {
	it("verifies with the stored secret first and notes it", async () => {
		const from = sources([{ source: "stored", secret: "whsec_stored" }], "whsec_env");
		const client = withConfiguredWebhookSecrets(stripe, "test", from);
		const event = await client.webhooks.constructEventAsync(payload, signed("whsec_stored"), "ignored");
		expect(event.id).toBe("evt_1");
		expect(from.record).toHaveBeenCalledWith("test", { id: "evt_1", type: "customer.subscription.updated" }, "stored");
	});

	it("accepts the rotated-out secret during its grace period", async () => {
		const from = sources([
			{ source: "stored", secret: "whsec_new" },
			{ source: "previous", secret: "whsec_old" },
		]);
		const client = withConfiguredWebhookSecrets(stripe, "live", from);
		await client.webhooks.constructEventAsync(payload, signed("whsec_old"), "ignored");
		expect(from.record.mock.calls[0]?.[2]).toBe("previous");
	});

	it("falls back to STRIPE_WEBHOOK_SECRET", async () => {
		const from = sources([{ source: "stored", secret: "whsec_stored" }], "whsec_env");
		const client = withConfiguredWebhookSecrets(stripe, "test", from);
		await client.webhooks.constructEventAsync(payload, signed("whsec_env"), "ignored");
		expect(from.record.mock.calls[0]?.[2]).toBe("env");
	});

	it("ignores STRIPE_WEBHOOK_SECRET once a stored secret is past its grace", async () => {
		const from = sources([{ source: "stored", secret: "whsec_stored" }], "whsec_env", false);
		const client = withConfiguredWebhookSecrets(stripe, "test", from);
		await expect(client.webhooks.constructEventAsync(payload, signed("whsec_env"), "ignored")).rejects.toThrow();
		expect(from.record).not.toHaveBeenCalled();
	});

	it("refuses every delivery when the server key is missing or not a Stripe secret key", async () => {
		const from = sources([{ source: "stored", secret: "whsec_stored" }], "whsec_env");
		const client = withConfiguredWebhookSecrets(stripe, () => null, from);
		await expect(client.webhooks.constructEventAsync(payload, signed("whsec_stored"), "x")).rejects.toBeInstanceOf(
			NoStripeKeyError,
		);
	});

	it("ignores the secret the plugin passes, and refuses a forged or tampered body", async () => {
		const client = withConfiguredWebhookSecrets(
			stripe,
			"test",
			sources([{ source: "stored", secret: "whsec_stored" }]),
		);
		await expect(
			client.webhooks.constructEventAsync(payload, signed("whsec_attacker"), "whsec_attacker"),
		).rejects.toThrow();
		await expect(client.webhooks.constructEventAsync(`${payload} `, signed("whsec_stored"), "x")).rejects.toThrow();
	});

	it("refuses everything when no secret is configured", async () => {
		const client = withConfiguredWebhookSecrets(stripe, "test", sources([]));
		await expect(client.webhooks.constructEventAsync(payload, signed("whsec_x"), "x")).rejects.toBeInstanceOf(
			NoWebhookSecretError,
		);
	});

	it("rejects an old signature (replay outside the tolerance)", async () => {
		const client = withConfiguredWebhookSecrets(stripe, "test", sources([{ source: "stored", secret: "whsec_s" }]));
		const msPerSecond = 1000;
		const tenMinutesInSeconds = 600;
		const tenMinutesAgo = Math.floor(Date.now() / msPerSecond) - tenMinutesInSeconds;
		const header = stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_s", timestamp: tenMinutesAgo });
		await expect(client.webhooks.constructEventAsync(payload, header, "x")).rejects.toThrow();
	});

	it("still serves every other API of the client", () => {
		const client = withConfiguredWebhookSecrets(stripe, "test", sources([]));
		expect(client.subscriptions).toBe(stripe.subscriptions);
		expect(client.customers).toBe(stripe.customers);
	});
});

describe("live-mode guard", () => {
	const now = new Date("2026-12-14T10:00:00Z");
	const fresh = new Date("2026-12-14T09:55:00Z");
	const base = {
		isAdmin: true,
		mode: "live" as const,
		confirmation: LIVE_CONFIRMATION,
		sessionCreatedAt: fresh,
		now,
		password: "ok" as const,
	};

	it("lets an administrator act in test mode without the live proofs", () => {
		expect(guardBillingAction({ ...base, mode: "test", confirmation: undefined, password: "absent" })).toEqual({
			ok: true,
		});
		expect(guardBillingAction({ ...base, mode: "test", isAdmin: false })).toEqual({ ok: false, refusal: "not-admin" });
	});

	it("needs LIVE typed, a session under ten minutes and the password in live mode", () => {
		expect(guardBillingAction(base)).toEqual({ ok: true });
		expect(guardBillingAction({ ...base, confirmation: "live" })).toMatchObject({ refusal: "confirmation" });
		expect(guardBillingAction({ ...base, sessionCreatedAt: new Date("2026-12-14T09:50:00Z") })).toMatchObject({
			refusal: "stale-session",
		});
		expect(guardBillingAction({ ...base, password: "absent" })).toMatchObject({ refusal: "password-required" });
		expect(guardBillingAction({ ...base, password: "wrong" })).toMatchObject({ refusal: "password-wrong" });
	});

	it("accepts a fresh sign-in alone for an account without a password", () => {
		expect(guardBillingAction({ ...base, password: "no-credential" })).toEqual({ ok: true });
	});
});

describe("key description", () => {
	it("tells mode and kind, and keeps only the last four characters", () => {
		expect(stripeKeyInfo("rk_live_51HxAbCdEfGhIjKl")).toEqual({ mode: "live", kind: "restricted", last4: "IjKl" });
		expect(stripeKeyInfo("sk_test_4eC39HqLyjWDarjt")).toEqual({ mode: "test", kind: "secret", last4: "arjt" });
		expect(stripeKeyInfo("pk_live_51HxAbCdEf")).toBeNull();
		expect(stripeKeyInfo(undefined)).toBeNull();
	});
});
