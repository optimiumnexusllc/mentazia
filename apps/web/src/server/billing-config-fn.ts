/** /admin/billing server functions: the session becomes a BillingActor, the rest is billing-config-core. */

import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { configuredStripeKey, getStripeClient, type PasswordCheck } from "@workspace/deployment/billing/admin";
import { recordCatalogPrices } from "@workspace/lib/billing/catalog-prices";
import { type LivemodeFilter, lastBillingEvents, lastWebhookEventAt } from "@workspace/lib/billing/events";
import { db } from "@workspace/lib/db/db";
import { account } from "@workspace/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { adminStateOf, isAdmin } from "@/lib/auth/helpers";
import { auth } from "@/lib/auth/server";
import { AuthenticationRequiredError } from "@/lib/auth/session-errors";
import {
	type BillingActor,
	type BillingDeps,
	type BillingEventsReader,
	billingAuditLog,
	connectionStatus,
	previewPriceSync,
	repairWebhook,
	runPriceSync,
	webhookStatus,
} from "./billing-config-core";

function keyLivemode(): LivemodeFilter {
	const mode = configuredStripeKey()?.mode;
	return mode ? mode === "live" : null;
}

const recentEvents: BillingEventsReader = async (limit) =>
	(await lastBillingEvents(limit, keyLivemode())).map((event) => ({
		id: event.stripeEventId,
		type: event.type,
		receivedAt: event.receivedAt,
		status: event.status,
		source: event.source,
	}));

const deps: BillingDeps = {
	key: configuredStripeKey,
	client: getStripeClient,
	appUrl: () => process.env.APP_URL || process.env.VITE_APP_URL,
	envWebhookSecret: () => Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim()),
	now: () => new Date(),
	lastEvents: recentEvents,
	lastWebhookAt: () => lastWebhookEventAt(keyLivemode()),
	recordPrices: recordCatalogPrices,
};

async function hasPasswordCredential(userId: string): Promise<boolean> {
	const [row] = await db
		.select({ id: account.id })
		.from(account)
		.where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
		.limit(1);
	return Boolean(row);
}

async function checkPassword(userId: string, headers: Headers, password: string | undefined): Promise<PasswordCheck> {
	if (!(await hasPasswordCredential(userId))) return "no-credential";
	if (!password) return "absent";
	try {
		await auth.api.verifyPassword({ body: { password }, headers });
		return "ok";
	} catch {
		return "wrong";
	}
}

/** Read past the cookie cache, so a revoked session or a fresh sign-in counts at once. */
async function currentActor(): Promise<BillingActor> {
	const headers = getRequestHeaders();
	const session = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
	if (!session) throw new AuthenticationRequiredError();
	const sessionRow = session.session as { createdAt: Date | string; impersonatedBy?: string | null };
	return {
		userId: session.user.id,
		email: session.user.email ?? session.user.id,
		isAdmin: isAdmin(session) && (await adminStateOf(session)) === "ok",
		impersonated: Boolean(sessionRow.impersonatedBy),
		sessionCreatedAt: new Date(sessionRow.createdAt),
		checkPassword: (password) => checkPassword(session.user.id, headers, password),
	};
}

export const getStripeConnectionFn = createServerFn({ method: "GET" }).handler(async () =>
	connectionStatus(await currentActor(), deps),
);

export const getWebhookStatusFn = createServerFn({ method: "GET" }).handler(async () =>
	webhookStatus(await currentActor(), deps),
);

export const getPricePreviewFn = createServerFn({ method: "GET" }).handler(async () =>
	previewPriceSync(await currentActor(), deps),
);

export const getBillingAuditFn = createServerFn({ method: "GET" }).handler(async () => {
	const entries = await billingAuditLog(await currentActor());
	return entries.map((entry) => ({
		...entry,
		at: entry.at.toISOString(),
		before: entry.before == null ? null : JSON.stringify(entry.before, null, 2),
		after: entry.after == null ? null : JSON.stringify(entry.after, null, 2),
	}));
});

const MAX_PASSWORD = 1024;
const MAX_CONFIRMATION = 16;
const FINGERPRINT_LENGTH = 24;

const proofs = {
	confirmation: z.string().max(MAX_CONFIRMATION).optional(),
	password: z.string().max(MAX_PASSWORD).optional(),
	attempt: z.string().uuid(),
};

export const repairWebhookFn = createServerFn({ method: "POST" })
	.validator(z.object({ rotate: z.boolean(), ...proofs }))
	.handler(async ({ data }) => repairWebhook(await currentActor(), deps, data));

export const runPriceSyncFn = createServerFn({ method: "POST" })
	.validator(z.object({ fingerprint: z.string().length(FINGERPRINT_LENGTH), ...proofs }))
	.handler(async ({ data }) => runPriceSync(await currentActor(), deps, data));
