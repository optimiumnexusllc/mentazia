/** The read-only part of /admin/billing: which Stripe account the server's key reaches, and what it can do. */

import { redactSecrets } from "@workspace/lib/billing/config-store";
import Stripe from "stripe";
import type { StripeKeyInfo } from "./stripe-key";

export type ConnectionClient = {
	accounts: Pick<Stripe["accounts"], "retrieve">;
	tax: { settings: Pick<Stripe["tax"]["settings"], "retrieve"> };
};

export interface AccountView {
	id: string;
	name: string | null;
	country: string | null;
	defaultCurrency: string | null;
	chargesEnabled: boolean;
	payoutsEnabled: boolean;
	detailsSubmitted: boolean;
	requirementsDue: number;
}

export type Probe<T> = { ok: true; value: T } | { ok: false; message: string; permission: boolean };

export interface StripeConnectionView {
	mode: StripeKeyInfo["mode"];
	keyKind: StripeKeyInfo["kind"];
	keyLast4: string;
	/** The version this server's SDK sends with every request. */
	apiVersion: string;
	account: Probe<AccountView>;
	tax: Probe<{ status: string }>;
}

const HTTP_FORBIDDEN = 403;

function failure(error: unknown): { ok: false; message: string; permission: boolean } {
	const permission =
		error instanceof Stripe.errors.StripePermissionError ||
		(error instanceof Stripe.errors.StripeError && error.statusCode === HTTP_FORBIDDEN);
	const message = error instanceof Error ? error.message : String(error);
	return { ok: false, message: redactSecrets(message), permission };
}

async function probe<T>(run: () => Promise<T>): Promise<Probe<T>> {
	try {
		return { ok: true, value: await run() };
	} catch (error) {
		return failure(error);
	}
}

export function accountView(account: Stripe.Account): AccountView {
	return {
		id: account.id,
		name: account.settings?.dashboard?.display_name || account.business_profile?.name || null,
		country: account.country ?? null,
		defaultCurrency: account.default_currency ?? null,
		chargesEnabled: account.charges_enabled === true,
		payoutsEnabled: account.payouts_enabled === true,
		detailsSubmitted: account.details_submitted === true,
		requirementsDue: account.requirements?.currently_due?.length ?? 0,
	};
}

export async function readStripeConnection(
	client: ConnectionClient,
	key: StripeKeyInfo,
): Promise<StripeConnectionView> {
	const [account, tax] = await Promise.all([
		probe(async () => accountView(await client.accounts.retrieve(null))),
		probe(async () => ({ status: (await client.tax.settings.retrieve()).status })),
	]);
	return { mode: key.mode, keyKind: key.kind, keyLast4: key.last4, apiVersion: Stripe.API_VERSION, account, tax };
}
