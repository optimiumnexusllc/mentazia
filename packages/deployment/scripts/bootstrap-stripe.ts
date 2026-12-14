/**
 * Provisions a Stripe account (test or live) with the plans.ts catalog, with the same code as the
 * "Synchroniser" button of /admin/billing. Safe to re-run: only what differs is changed. A changed amount gets
 * a new price and the lookup key moves to it; existing subscriptions keep their old price.
 *
 * Usage:
 *   STRIPE_SECRET_KEY=rk_test_... pnpm -C packages/deployment exec tsx scripts/bootstrap-stripe.ts
 */

import Stripe from "stripe";
import { countSubscribers, executeCatalogSync, readCatalogState, type SyncAction } from "../src/billing/catalog-sync";
import { stripeKeyInfo } from "../src/billing/stripe-key";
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
			console.log(`  ${capped ? "≥" : ""}${count} subscription(s) stay on the old price`);
		}
	}, Promise.resolve());
}

async function main() {
	const key = process.env.STRIPE_SECRET_KEY;
	const info = stripeKeyInfo(key);
	if (!key || !info) {
		console.error("STRIPE_SECRET_KEY is required (sk_… or rk_…)");
		process.exit(1);
	}
	const stripe = new Stripe(key);
	const state = await readCatalogState(stripe);
	console.log(`Stripe ${info.mode} mode, key …${info.last4}`);
	if (state.actions.length === 0) {
		console.log("= every catalog price is already in Stripe");
	}
	await printPlan(stripe, state.actions);
	const result = await executeCatalogSync(stripe, info.mode, state.actions, state.products);
	if (result.failed) {
		console.error(`\n✗ ${describe(result.failed.action)}: ${result.failed.message}`);
		process.exit(1);
	}

	console.log("\nStripe catalog is in sync with packages/config/src/plans.ts");
	console.log(`Webhook: create it from /admin/billing, or by hand at <APP_URL>${WEBHOOK_PATH}`);
	console.log(`Events: ${requiredWebhookEventTypes().join(", ")}`);
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
});
