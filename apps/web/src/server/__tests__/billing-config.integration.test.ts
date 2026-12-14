import { randomUUID } from "node:crypto";
import { knownCatalogPrices, recordCatalogPrices } from "@workspace/lib/billing/catalog-prices";
import {
	ENV_SECRET_GRACE_MS,
	PREVIOUS_SECRET_GRACE_MS,
	saveStoredWebhook,
	storedWebhookSecrets,
} from "@workspace/lib/billing/config-store";
import { db } from "@workspace/lib/db/db";
import { billingAuditLog, billingCatalogPrices, billingConfigWebhook } from "@workspace/lib/db/schema-billing";
import { publicToolCounters } from "@workspace/lib/db/schema-public-tools";
import { SEALED } from "@workspace/lib/sealed-contexts";
import { openSecret } from "@workspace/lib/secret-box";
import { like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeStripe, offlineStripe } from "../../../../../packages/deployment/src/billing/fake-stripe.testkit";
import {
	DEFAULT_SECRET_SOURCES,
	withConfiguredWebhookSecrets,
} from "../../../../../packages/deployment/src/billing/webhook-verify";
import {
	BillingAccessError,
	type BillingActor,
	type BillingDeps,
	type BillingStripeClient,
	previewPriceSync,
	billingAuditLog as readAudit,
	repairWebhook,
	runPriceSync,
	webhookStatus,
} from "../billing-config-core";

const APP = "https://app.example.com";
const WEBHOOK_URL = `${APP}/api/auth/stripe/webhook`;
const START = new Date("2026-12-14T10:00:00Z");
const MINUTE_MS = 60_000;
const signer = offlineStripe();
const RECENT_SIGN_IN_MINUTES = 2;
const STALE_SIGN_IN_MINUTES = 11;
const ACTIONS_ALLOWED = 6;
const FINGERPRINT_LENGTH = 24;
const PASSWORD = "right horse";

async function passwordCheck(password: string | undefined) {
	if (password === PASSWORD) return "ok" as const;
	return password ? ("wrong" as const) : ("absent" as const);
}

/** Calls `step` for each item, one after the other. */
async function inTurn<T, R>(items: readonly T[], step: (item: T) => Promise<R>): Promise<R[]> {
	return items.reduce<Promise<R[]>>(
		async (previous, item) => [...(await previous), await step(item)],
		Promise.resolve([]),
	);
}

let fake: FakeStripe;
let now: Date;
let mode: "test" | "live";
let envSecret: string | undefined;
let userSeq = 0;

function deps(): BillingDeps {
	return {
		key: () => ({ mode, kind: "restricted", last4: "abcd" }),
		client: () => fake.asStripe<BillingStripeClient>(),
		appUrl: () => APP,
		envWebhookSecret: () => Boolean(envSecret),
		now: () => now,
		lastEvents: null,
		lastWebhookAt: null,
		recordPrices: recordCatalogPrices,
	};
}

const attempt = () => randomUUID();

function actor(overrides: Partial<BillingActor> = {}): BillingActor {
	userSeq += 1;
	return {
		userId: `admin-${userSeq}`,
		email: `admin${userSeq}@example.com`,
		isAdmin: true,
		impersonated: false,
		sessionCreatedAt: new Date(now.getTime() - RECENT_SIGN_IN_MINUTES * MINUTE_MS),
		checkPassword: passwordCheck,
		...overrides,
	};
}

async function auditRows() {
	return db.select().from(billingAuditLog);
}

function signed(payload: string, secret: string): string {
	return signer.webhooks.generateTestHeaderString({ payload, secret });
}

beforeAll(() => {
	vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-that-is-long-enough");
});

afterAll(() => {
	vi.unstubAllEnvs();
});

beforeEach(async () => {
	fake = new FakeStripe();
	now = START;
	mode = "test";
	envSecret = undefined;
	await db.delete(billingConfigWebhook);
	await db.delete(billingAuditLog);
	await db.delete(publicToolCounters).where(like(publicToolCounters.key, "billing-%"));
	await db.delete(billingCatalogPrices);
});

describe("access", () => {
	it("refuses everything to a user who is not an instance administrator", async () => {
		const user = actor({ isAdmin: false });
		await expect(webhookStatus(user, deps())).rejects.toBeInstanceOf(BillingAccessError);
		await expect(previewPriceSync(user, deps())).rejects.toBeInstanceOf(BillingAccessError);
		await expect(repairWebhook(user, deps(), { rotate: false, attempt: attempt() })).rejects.toBeInstanceOf(
			BillingAccessError,
		);
		await expect(readAudit(user)).rejects.toBeInstanceOf(BillingAccessError);
		expect(fake.callsTo("webhookEndpoints.create")).toEqual([]);
	});

	it("refuses an administrator acting as another user, and audits it", async () => {
		const result = await repairWebhook(actor({ impersonated: true }), deps(), { rotate: false, attempt: attempt() });
		expect(result).toMatchObject({ ok: false, refusal: "impersonated" });
		expect((await auditRows())[0]).toMatchObject({ outcome: "denied", action: "webhook.repair" });
	});

	it("limits the rate of actions per administrator", async () => {
		const admin = actor();
		const attempts = Array.from({ length: ACTIONS_ALLOWED + 1 }, (_, index) => index);
		const results = await inTurn(attempts, () => repairWebhook(admin, deps(), { rotate: false, attempt: attempt() }));
		expect(results.slice(0, ACTIONS_ALLOWED).every((result) => result.ok)).toBe(true);
		expect(results[ACTIONS_ALLOWED]).toMatchObject({ ok: false, refusal: "rate-limited" });
	});
});

describe("webhook in one click", () => {
	it("creates the endpoint, stores its secret sealed, and audits without the secret", async () => {
		const result = await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		expect(result).toMatchObject({ ok: true, value: { created: true } });
		const [row] = await db.select().from(billingConfigWebhook);
		const created = fake.endpoints[0];
		expect(row?.endpointId).toBe(created?.id);
		expect(row?.secretSealed.startsWith("v1.")).toBe(true);
		expect(row?.secretSealed).not.toContain("whsec_");
		expect(openSecret(row?.secretSealed ?? "", SEALED.billingWebhookSecret)?.startsWith("whsec_")).toBe(true);
		const audit = await auditRows();
		expect(audit).toHaveLength(1);
		expect(JSON.stringify(audit)).not.toContain("whsec_");

		const status = await webhookStatus(actor(), deps());
		expect(status.secretSource).toBe("stored");
		expect(status.inspection?.healthy).toBe(true);
		expect(status.repairPlan).toEqual([]);
		expect(JSON.stringify(status)).not.toContain("whsec_");
	});

	it("creates the endpoint again when a new click follows its deletion in Stripe", async () => {
		const first = await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		expect(first).toMatchObject({ ok: true, value: { created: true } });
		fake.endpoints = [];
		const again = await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		expect(again).toMatchObject({ ok: true, value: { created: true } });
		expect(fake.endpoints).toHaveLength(1);
		expect((await webhookStatus(actor(), deps())).inspection?.healthy).toBe(true);
	});

	it("is idempotent: a second click changes nothing", async () => {
		await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		const again = await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		expect(again).toMatchObject({ ok: true, value: { actions: [], created: false } });
		expect(fake.endpoints).toHaveLength(1);
		expect(fake.callsTo("webhookEndpoints.create")).toHaveLength(1);
	});

	it("replaces an endpoint made by hand and removes duplicates", async () => {
		const manual = {
			url: WEBHOOK_URL,
			status: "enabled" as const,
			enabled_events: ["*"],
			api_version: null,
			metadata: {},
			livemode: false,
		};
		fake.endpoints.push({ id: "we_manual1", ...manual }, { id: "we_manual2", ...manual });
		const before = await webhookStatus(actor(), deps());
		expect(before.inspection?.issues.map((issue) => issue.code)).toContain("duplicate");
		expect(before.repairPlan.map((action) => action.kind)).toEqual(["create", "delete", "delete"]);
		await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		expect(fake.endpoints.map((endpoint) => endpoint.id)).not.toContain("we_manual1");
		expect(fake.endpoints).toHaveLength(1);
	});

	it("verifies deliveries with the stored secret first, then STRIPE_WEBHOOK_SECRET during its grace only", async () => {
		now = new Date();
		await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		const [stored] = (await storedWebhookSecrets("test")).secrets;
		const client = withConfiguredWebhookSecrets(signer, "test", {
			...DEFAULT_SECRET_SOURCES,
			env: () => "whsec_from_env",
		});
		const payload = JSON.stringify({
			id: "evt_42",
			object: "event",
			type: "checkout.session.completed",
			data: { object: {} },
		});
		await client.webhooks.constructEventAsync(payload, signed(payload, stored?.secret ?? ""), "placeholder");
		let status = await webhookStatus(actor(), deps());
		expect(status.stored?.lastEvent).toMatchObject({
			id: "evt_42",
			type: "checkout.session.completed",
			secret: "stored",
		});

		await client.webhooks.constructEventAsync(payload, signed(payload, "whsec_from_env"), "placeholder");
		status = await webhookStatus(actor(), deps());
		expect(status.stored?.lastEvent?.secret).toBe("env");
		await expect(client.webhooks.constructEventAsync(payload, signed(payload, "whsec_other"), "x")).rejects.toThrow();

		const later = new Date(now.getTime() + ENV_SECRET_GRACE_MS + MINUTE_MS);
		expect((await storedWebhookSecrets("test", later)).envAccepted).toBe(false);
		now = later;
		envSecret = "whsec_from_env";
		expect((await webhookStatus(actor(), deps())).envSecretIgnored).toBe(true);
	});

	it("falls back to STRIPE_WEBHOOK_SECRET when the stored secret no longer opens, and says so", async () => {
		await saveStoredWebhook(
			{
				mode: "test",
				accountId: null,
				endpointId: "we_sealed_elsewhere",
				url: WEBHOOK_URL,
				enabledEvents: [],
				secret: "whsec_sealed",
				updatedBy: "ops@example.com",
			},
			new Date(START.getTime() - ENV_SECRET_GRACE_MS * 2),
		);
		vi.stubEnv("BETTER_AUTH_SECRET", "another-secret-after-a-rotation-long-enough");
		try {
			const stored = await storedWebhookSecrets("test");
			expect(stored).toEqual({ secrets: [], envAccepted: true });
			const status = await webhookStatus(actor(), deps());
			expect(status.stored).toMatchObject({ hasSecret: false, secretUnreadable: true, envSecretAccepted: true });
		} finally {
			vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-that-is-long-enough");
		}
	});

	it("rotates without a gap: the old secret still verifies for a grace period, then no more", async () => {
		await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		const [old] = (await storedWebhookSecrets("test", now)).secrets;
		const oldEndpoint = fake.endpoints[0]?.id;
		const rotated = await repairWebhook(actor(), deps(), { rotate: true, attempt: attempt() });
		expect(rotated).toMatchObject({ ok: true, value: { created: true, deleted: [oldEndpoint] } });
		const during = (await storedWebhookSecrets("test", now)).secrets;
		expect(during.map((secret) => secret.source)).toEqual(["stored", "previous"]);
		expect(during[1]?.secret).toBe(old?.secret);
		const after = (await storedWebhookSecrets("test", new Date(now.getTime() + PREVIOUS_SECRET_GRACE_MS + 1))).secrets;
		expect(after.map((secret) => secret.source)).toEqual(["stored"]);
		expect(after[0]?.secret).not.toBe(old?.secret);
	});

	it("keeps the test and live secrets apart", async () => {
		await repairWebhook(actor(), deps(), { rotate: false, attempt: attempt() });
		expect(await storedWebhookSecrets("live")).toEqual({ secrets: [], envAccepted: true });
	});
});

describe("live mode", () => {
	beforeEach(() => {
		mode = "live";
	});

	it("needs LIVE typed, a fresh session and the password, and audits each refusal", async () => {
		const expectations: Array<[Partial<BillingActor>, { confirmation?: string; password?: string }, string]> = [
			[{}, { password: PASSWORD }, "confirmation"],
			[
				{ sessionCreatedAt: new Date(START.getTime() - STALE_SIGN_IN_MINUTES * MINUTE_MS) },
				{ confirmation: "LIVE", password: PASSWORD },
				"stale-session",
			],
			[{}, { confirmation: "LIVE" }, "password-required"],
			[{}, { confirmation: "LIVE", password: "wrong" }, "password-wrong"],
		];
		const results = await inTurn(expectations, ([overrides, input]) =>
			repairWebhook(actor(overrides), deps(), { rotate: false, attempt: attempt(), ...input }),
		);
		expect(results.map((result) => (result.ok ? "ok" : result.refusal))).toEqual(
			expectations.map(([, , refusal]) => refusal),
		);
		expect(fake.callsTo("webhookEndpoints.create")).toEqual([]);
		const audit = await auditRows();
		expect(audit).toHaveLength(expectations.length);
		expect(audit.every((row) => row.outcome === "denied" && row.mode === "live")).toBe(true);
		expect(JSON.stringify(audit)).not.toContain(PASSWORD);

		const ok = await repairWebhook(actor(), deps(), {
			rotate: false,
			attempt: attempt(),
			confirmation: "LIVE",
			password: PASSWORD,
		});
		expect(ok).toMatchObject({ ok: true });
	});
});

describe("price synchronization", () => {
	it("runs exactly the previewed plan, once", async () => {
		const admin = actor();
		const preview = await previewPriceSync(admin, deps());
		expect(preview.actions.length).toBeGreaterThan(0);
		const refused = await runPriceSync(admin, deps(), {
			fingerprint: "0".repeat(FINGERPRINT_LENGTH),
			attempt: attempt(),
		});
		expect(refused).toMatchObject({ ok: false, refusal: "plan-changed" });
		expect(fake.callsTo("prices.create")).toEqual([]);

		const run = await runPriceSync(admin, deps(), { fingerprint: preview.fingerprint, attempt: attempt() });
		expect(run).toMatchObject({ ok: true, value: { failed: null } });
		const created = fake.prices.length;
		const again = await runPriceSync(admin, deps(), { fingerprint: preview.fingerprint, attempt: attempt() });
		expect(again).toMatchObject({ ok: false, refusal: "plan-changed" });
		expect(fake.prices).toHaveLength(created);
		expect((await previewPriceSync(admin, deps())).actions).toEqual([]);
		expect((await auditRows()).find((row) => row.action === "prices.sync" && row.outcome === "ok")).toBeDefined();
	});

	it("records every catalog price by id, the replaced one included, so its subscribers stay recognized", async () => {
		const admin = actor();
		const first = await previewPriceSync(admin, deps());
		await runPriceSync(admin, deps(), { fingerprint: first.fingerprint, attempt: attempt() });
		const price = fake.prices[0];
		if (!price) throw new Error("no price");
		price.unit_amount += 1;
		const preview = await previewPriceSync(admin, deps());
		await runPriceSync(admin, deps(), { fingerprint: preview.fingerprint, attempt: attempt() });
		const known = await knownCatalogPrices();
		expect(known.get(price.id)).toBe(price.metadata.elmo_price_key);
		expect(fake.prices.find((candidate) => candidate.id === price.id)?.lookup_key).toBeNull();
		expect(known.size).toBe(fake.prices.length);
	});

	it("counts the subscriptions that stay on a replaced price", async () => {
		const admin = actor();
		const first = await previewPriceSync(admin, deps());
		await runPriceSync(admin, deps(), { fingerprint: first.fingerprint, attempt: attempt() });
		const price = fake.prices[0];
		if (!price) throw new Error("no price");
		price.unit_amount += 1;
		fake.subscriptionsByPrice.set(price.id, [{ status: "active" }, { status: "canceled" }]);
		const preview = await previewPriceSync(admin, deps());
		expect(preview.actions).toEqual([expect.objectContaining({ kind: "create-price", replaces: price.id })]);
		expect(preview.subscribers[price.id]).toEqual({ count: 1, capped: false });
	});
});
