/**
 * End-to-end check of Paiements › Configuration against a real Stripe test account, with the same code as
 * /admin/billing: reads the account, synchronizes the prices (twice, to show the second run does nothing),
 * creates or repairs the webhook, stores its secret sealed in the database, checks that a delivery signed
 * with it is accepted, then waits for a real event sent with the Stripe CLI.
 *
 * Usage (test keys only; same DATABASE_URL and BETTER_AUTH_SECRET as the server):
 *   STRIPE_SECRET_KEY=rk_test_… APP_URL=https://app.example.com pnpm --filter @workspace/deployment stripe:verify
 *   … stripe:verify --wait     then, in another terminal: stripe trigger customer.subscription.updated
 */

import { randomUUID } from "node:crypto";
import { recordCatalogPrices } from "@workspace/lib/billing/catalog-prices";
import { appendBillingAudit, readStoredWebhook, saveStoredWebhook } from "@workspace/lib/billing/config-store";
import { pool } from "@workspace/lib/db/db";
import Stripe from "stripe";
import { executeCatalogSync, readCatalogState } from "../src/billing/catalog-sync";
import { readStripeConnection } from "../src/billing/connection";
import { stripeKeyInfo } from "../src/billing/stripe-key";
import { billingWebhookUrl, requiredWebhookEventTypes } from "../src/billing/webhook-events";
import {
	applyWebhookPlan,
	inspectWebhookEndpoints,
	listEndpoints,
	planWebhookRepair,
	webhookIdempotencyKey,
} from "../src/billing/webhook-setup";
import { DEFAULT_SECRET_SOURCES, withConfiguredWebhookSecrets } from "../src/billing/webhook-verify";

const ACTOR = "cli:stripe-verify";
const WAIT_SECONDS = 120;
const POLL_MS = 3000;
const MS_PER_SECOND = 1000;

function step(ok: boolean, text: string): void {
	console.log(`${ok ? "✓" : "✗"} ${text}`);
	if (!ok) process.exitCode = 1;
}

async function checkPrices(stripe: Stripe, mode: "test" | "live"): Promise<void> {
	const before = await readCatalogState(stripe);
	console.log(`  ${before.actions.length} step(s) to bring Stripe in line with plans.ts`);
	const result = await executeCatalogSync(stripe, {
		mode,
		state: before,
		attempt: randomUUID(),
		record: recordCatalogPrices,
	});
	step(
		result.failed === null,
		`prices synchronized (${result.done.length} step(s))${result.failed ? `: ${result.failed.message}` : ""}`,
	);
	await appendBillingAudit({
		actorId: ACTOR,
		actorEmail: ACTOR,
		action: "prices.sync",
		mode,
		outcome: result.failed ? "error" : "ok",
		summary: `stripe:verify, ${result.done.length} étape(s)`,
	});
	const after = await readCatalogState(stripe);
	step(after.actions.length === 0, "a second synchronization finds nothing left to do");
	step(
		after.rows.every((row) => row.status === "ok"),
		"every plan and add-on price matches the code in USD, EUR, XOF and XAF",
	);
	step(
		after.portal.status === "ok",
		after.portal.status === "missing"
			? "no customer portal is saved in Stripe: save it in the dashboard with immediate proration invoicing"
			: `the customer portal invoices plan changes at once (${after.portal.status})`,
	);
}

async function checkWebhook(stripe: Stripe, mode: "test" | "live", url: string): Promise<void> {
	const required = requiredWebhookEventTypes();
	const stored = await readStoredWebhook(mode);
	const storedId = stored?.hasSecret ? stored.endpointId : null;
	const inspection = inspectWebhookEndpoints(await listEndpoints(stripe), {
		url,
		required,
		storedEndpointId: storedId,
	});
	const actions = planWebhookRepair(inspection, storedId, { rotate: false, required });
	console.log(`  ${actions.length} webhook change(s): ${actions.map((action) => action.kind).join(", ") || "none"}`);
	await applyWebhookPlan(stripe, actions, {
		idempotencyKey: webhookIdempotencyKey(mode, actions, randomUUID()),
		onCreated: (endpoint, secret) =>
			saveStoredWebhook({
				mode,
				accountId: null,
				endpointId: endpoint.id,
				url: endpoint.url,
				enabledEvents: endpoint.enabledEvents,
				secret,
				updatedBy: ACTOR,
			}),
	});
	const now = await readStoredWebhook(mode);
	const check = inspectWebhookEndpoints(await listEndpoints(stripe), {
		url,
		required,
		storedEndpointId: now?.endpointId ?? null,
	});
	step(
		check.healthy && check.issues.length === 0,
		`webhook ${check.current?.id ?? "?"} at ${url} with ${required.length} events`,
	);
	step(now?.hasSecret === true, "its signing secret is stored sealed and opens with BETTER_AUTH_SECRET");

	const verifying = withConfiguredWebhookSecrets(stripe, mode, { ...DEFAULT_SECRET_SOURCES, record: async () => {} });
	const [secret] = (await DEFAULT_SECRET_SOURCES.stored(mode)).secrets;
	const payload = JSON.stringify({ id: "evt_stripe_verify", object: "event", type: "ping", data: { object: {} } });
	const header = stripe.webhooks.generateTestHeaderString({ payload, secret: secret?.secret ?? "" });
	const event = await verifying.webhooks.constructEventAsync(payload, header, "unused").catch(() => null);
	step(
		event?.id === "evt_stripe_verify",
		"a delivery signed with the stored secret is accepted by the webhook's verifier",
	);
}

async function waitForEvent(mode: "test" | "live"): Promise<void> {
	const since = new Date();
	console.log(`\nWaiting ${WAIT_SECONDS} s for a delivery. Run: stripe trigger customer.subscription.updated`);
	const deadline = Date.now() + WAIT_SECONDS * MS_PER_SECOND;
	const poll = async (): Promise<boolean> => {
		const last = (await readStoredWebhook(mode))?.lastEvent;
		if (last && last.at > since) {
			step(true, `received ${last.type} (${last.id}), verified with the ${last.secret} secret`);
			return true;
		}
		if (Date.now() >= deadline) return false;
		await new Promise((resolve) => setTimeout(resolve, POLL_MS));
		return poll();
	};
	if (await poll()) return;
	step(false, "no delivery received: is APP_URL reachable from the internet and the app running this version?");
}

async function main() {
	const key = process.env.STRIPE_SECRET_KEY;
	const info = stripeKeyInfo(key);
	if (!key || !info) throw new Error("STRIPE_SECRET_KEY must be a server key (rk_test_… or sk_test_…)");
	if (info.mode !== "test") throw new Error("stripe:verify only runs with a test key");
	const target = billingWebhookUrl(process.env.APP_URL);
	if (!target.ok) throw new Error(`APP_URL must be the public HTTPS address of the app (${target.reason})`);
	const stripe = new Stripe(key);

	const connection = await readStripeConnection(stripe, info);
	console.log(`Stripe ${info.mode} mode, ${info.kind} key …${info.last4}, API ${connection.apiVersion}`);
	if (connection.account.ok) {
		const account = connection.account.value;
		console.log(`  account ${account.id} ${account.name ?? ""} (${account.country ?? "?"})`);
	} else {
		console.log(`  account details unavailable: ${connection.account.message}`);
	}

	await checkPrices(stripe, info.mode);
	await checkWebhook(stripe, info.mode, target.url);
	if (process.argv.includes("--wait")) await waitForEvent(info.mode);
}

main()
	.catch((error) => {
		console.error(`✗ ${error instanceof Error ? error.message : error}`);
		process.exitCode = 1;
	})
	.finally(() => pool.end());
