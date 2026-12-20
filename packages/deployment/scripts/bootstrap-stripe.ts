/**
 * Provisions a Stripe account (test or live) with the plans.ts catalog, with the same code as the
 * "Synchroniser" button of /admin/billing. Only what differs is changed, and it is printed first. A changed
 * amount gets a new price and the lookup key moves to it; existing subscriptions keep their old price, which
 * stays recognized as their plan or add-on (its id is recorded in billing_catalog_prices first).
 *
 * In live mode nothing is changed without confirmation: type LIVE when asked, or pass --yes. --dry-run prints
 * the plan and stops. Every run that changes something is written to billing_audit_log.
 *
 * Usage (same DATABASE_URL and BETTER_AUTH_SECRET as the server):
 *   STRIPE_SECRET_KEY=rk_test_... pnpm -C packages/deployment exec tsx scripts/bootstrap-stripe.ts [--dry-run] [--yes]
 */

import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { recordCatalogPrices } from "@workspace/lib/billing/catalog-prices";
import { appendBillingAudit } from "@workspace/lib/billing/config-store";
import { pool } from "@workspace/lib/db/db";
import Stripe from "stripe";
import { countSubscribers, executeCatalogSync, readCatalogState, type SyncAction } from "../src/billing/catalog-sync";
import { LIVE_CONFIRMATION } from "../src/billing/config-guard";
import type { PortalState } from "../src/billing/portal-config";
import { type StripeKeyInfo, stripeKeyInfo } from "../src/billing/stripe-key";
import { requiredWebhookEventTypes, WEBHOOK_PATH } from "../src/billing/webhook-events";

type Describe<K extends SyncAction["kind"]> = (action: Extract<SyncAction, { kind: K }>) => string;

const DESCRIBE: { [K in SyncAction["kind"]]: Describe<K> } = {
	"create-product": (action) => `+ product ${action.name}`,
	"reactivate-product": (action) => `~ product ${action.productId} reactivated`,
	"create-price": (action) =>
		action.replaces
			? `+ ${action.lookupKey} (new price, the lookup key moves from ${action.replaces})`
			: `+ ${action.lookupKey}`,
	"add-currencies": (action) =>
		`~ ${action.lookupKey} → ${action.priceId} (+ ${Object.keys(action.amounts).join(", ").toUpperCase()})`,
	"reactivate-price": (action) => `~ ${action.lookupKey} → ${action.priceId} reactivated`,
	"tag-price": (action) => `~ ${action.priceId} tagged as ${action.lookupKey}`,
	"portal-proration": (action) => `~ customer portal ${action.configurationId} invoices plan changes at once`,
};

const PORTAL_PROBLEM: Record<Exclude<PortalState["status"], "ok" | "proration">, string> = {
	missing:
		"! no customer portal is saved in Stripe: save it in the dashboard (Settings › Billing › Customer portal) with immediate proration invoicing",
	unreadable: "! the customer portal configuration cannot be read: the key needs write access to the customer portal",
};

function describe(action: SyncAction): string {
	return (DESCRIBE[action.kind] as Describe<SyncAction["kind"]>)(action as never);
}

async function printPlan(stripe: Stripe, actions: readonly SyncAction[]): Promise<void> {
	await actions.reduce<Promise<void>>(async (previous, action) => {
		await previous;
		console.log(describe(action));
		if (action.kind === "create-price" && action.replaces) {
			const { count, capped } = await countSubscribers(stripe, action.replaces);
			console.log(`  ${capped ? "≥" : ""}${count} subscription(s) stay on the old price, still recognized`);
		}
	}, Promise.resolve());
}

/** The operator who ran the command, for the audit log; the CLI has no signed-in user. */
function cliActor(): string {
	return `cli:${process.env.SUDO_USER || process.env.USER || "stripe-setup"}`;
}

async function confirmedLive(info: StripeKeyInfo, args: readonly string[]): Promise<boolean> {
	if (info.mode !== "live" || args.includes("--yes")) return true;
	if (!process.stdin.isTTY) {
		console.error(`Live mode: pass --yes to apply these changes without a terminal.`);
		return false;
	}
	const prompt = createInterface({ input: process.stdin, output: process.stdout });
	const answer = await prompt.question(`\nLive mode (key …${info.last4}). Type ${LIVE_CONFIRMATION} to apply: `);
	prompt.close();
	return answer.trim() === LIVE_CONFIRMATION;
}

async function audit(info: StripeKeyInfo, outcome: "ok" | "error" | "denied", summary: string, after?: unknown) {
	const actor = cliActor();
	await appendBillingAudit({
		actorId: actor,
		actorEmail: actor,
		action: "prices.sync",
		mode: info.mode,
		outcome,
		summary: `stripe-setup : ${summary}`,
		after,
	}).catch((error: unknown) => {
		console.error(`Audit log not written: ${error instanceof Error ? error.message : error}`);
	});
}

/** argv[0] is node, argv[1] the script. */
const FIRST_ARGUMENT = 2;

async function main(): Promise<number> {
	const args = process.argv.slice(FIRST_ARGUMENT);
	const key = process.env.STRIPE_SECRET_KEY;
	const info = stripeKeyInfo(key);
	if (!key || !info) {
		console.error("STRIPE_SECRET_KEY is required (sk_… or rk_…)");
		return 1;
	}
	const stripe = new Stripe(key);
	const state = await readCatalogState(stripe);
	console.log(`Stripe ${info.mode} mode, key …${info.last4}`);
	if (state.actions.length === 0) console.log("= every catalog price is already in Stripe");
	if (state.portal.status === "ok") console.log("= the customer portal invoices plan changes at once");
	else if (state.portal.status !== "proration") console.log(PORTAL_PROBLEM[state.portal.status]);
	await printPlan(stripe, state.actions);
	if (args.includes("--dry-run")) return 0;
	if (state.actions.length > 0 && !(await confirmedLive(info, args))) {
		console.error("Nothing changed.");
		await audit(info, "denied", "confirmation live absente");
		return 1;
	}
	const result = await executeCatalogSync(stripe, {
		mode: info.mode,
		state,
		attempt: randomUUID(),
		record: recordCatalogPrices,
	});
	const done = result.done.map((step) => ({ kind: step.action.kind, id: step.id }));
	if (result.failed) {
		const what = result.failed.action ? describe(result.failed.action) : "recording catalog prices";
		console.error(`\n✗ ${what}: ${result.failed.message}`);
		await audit(info, "error", `${done.length} étape(s) faite(s), échec : ${result.failed.message}`, done);
		return 1;
	}
	if (done.length > 0) await audit(info, "ok", `${done.length} étape(s) faite(s)`, done);

	console.log("\nStripe catalog is in sync with packages/config/src/plans.ts");
	console.log(`Webhook: create it from /admin/billing, or by hand at <APP_URL>${WEBHOOK_PATH}`);
	console.log(`Events: ${requiredWebhookEventTypes().join(", ")}`);
	return 0;
}

main()
	.then((code) => {
		process.exitCode = code;
	})
	.catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	})
	.finally(() => pool.end());
