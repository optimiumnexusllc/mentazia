/**
 * A provider's notification is only a hint that something changed: once its
 * signature checks out it makes Mentazia ask the provider, and the answer to that
 * question is what counts. A delivery already processed (same provider, same
 * bytes) is answered without doing anything again.
 */

import { isMobileMoneyProviderId } from "@workspace/config/mobile-money";
import { and, eq } from "drizzle-orm";
import { db } from "../db/db";
import { mobileMoneyPayments, mobileMoneyWebhookReceipts } from "../db/schema-mobile-money";
import { providerClient, webhookTokenMatches } from "./config-store";
import { journal } from "./journal";
import { type ConfirmOutcome, confirmPayment, findPaymentByReference, withoutTrailingSlashes } from "./payments";
import { trackRefundOf } from "./refunds";
import type { FetchLike } from "./types";

/** The address given to the provider: signatures that cover it are checked against it, not the Host received. */
export function webhookAddress(appUrl: string, provider: string, token: string): string {
	return `${withoutTrailingSlashes(appUrl)}/api/mobile-money/webhook/${provider}/${token}`;
}

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAVAILABLE = 503;

export interface WebhookOutcome {
	httpStatus: number;
	body: Record<string, unknown>;
	/** Whether the sender proved it holds the secret: rate limits treat the two differently. */
	signed: boolean;
	activatedPaymentId?: string;
}

async function alreadyProcessed(provider: string, digest: string): Promise<boolean> {
	const [row] = await db
		.select({ digest: mobileMoneyWebhookReceipts.digest })
		.from(mobileMoneyWebhookReceipts)
		.where(and(eq(mobileMoneyWebhookReceipts.provider, provider), eq(mobileMoneyWebhookReceipts.digest, digest)));
	return Boolean(row);
}

export async function receiveWebhook(input: {
	provider: string;
	token: string;
	headers: Headers;
	rawBody: string;
	/** The bytes as received, for signatures computed over them (pawaPay's Content-Digest). */
	rawBytes?: Uint8Array;
	/** APP_URL, from which the configured callback address is rebuilt. */
	appUrl?: string;
	fetchImpl?: FetchLike;
}): Promise<WebhookOutcome> {
	const { provider } = input;
	if (!isMobileMoneyProviderId(provider) || !(await webhookTokenMatches(provider, input.token))) {
		return { httpStatus: HTTP_NOT_FOUND, body: { error: "unknown_address" }, signed: false };
	}
	const loaded = await providerClient(provider, input.fetchImpl);
	if (!loaded) return { httpStatus: HTTP_UNAVAILABLE, body: { error: "not_configured" }, signed: false };

	const url = webhookAddress(input.appUrl ?? process.env.APP_URL ?? "", provider, input.token);
	const check = await loaded.client.checkWebhook({
		headers: input.headers,
		rawBody: input.rawBody,
		rawBytes: input.rawBytes,
		url,
	});
	if (!check.ok) {
		await journal({
			kind: "webhook_rejected",
			actor: "webhook",
			provider,
			detail: { reason: check.reason, ...(check.detail ? { detail: check.detail } : {}) },
		});
		const status = check.reason === "bad_signature" ? HTTP_UNAUTHORIZED : HTTP_BAD_REQUEST;
		// Unsigned, malformed or wrongly signed: nothing proves the sender holds a key, so the strict limit applies.
		return { httpStatus: status, body: { error: check.reason }, signed: false };
	}
	if (await alreadyProcessed(provider, check.digest)) {
		return { httpStatus: HTTP_OK, body: { ok: true, duplicate: true }, signed: true };
	}
	if (check.kind === "refund") return refundNotification(provider, check.reference, check.digest, input.fetchImpl);
	const payment = await findPaymentByReference(provider, check.reference);
	if (!payment) {
		await journal({ kind: "webhook_received", actor: "webhook", provider, detail: { unknownReference: true } });
		return { httpStatus: HTTP_OK, body: { ok: true, ignored: true }, signed: true };
	}
	await journal({
		kind: "webhook_received",
		actor: "webhook",
		provider,
		paymentId: payment.id,
		organizationId: payment.organizationId,
	});
	const outcome = await confirmPayment(payment.id, {
		actor: "webhook",
		fetchImpl: input.fetchImpl,
		transactionId: check.transactionId,
	});
	return settle(provider, check.digest, check.reference, outcome);
}

async function settle(
	provider: string,
	digest: string,
	reference: string,
	outcome: ConfirmOutcome | null,
): Promise<WebhookOutcome> {
	// A delivery that settled nothing (provider not reachable, payment still pending there) is not
	// recorded, so the provider's retry is processed again instead of being ignored as a replay.
	if (outcome && outcome.state !== "error" && outcome.state !== "pending") {
		await db.insert(mobileMoneyWebhookReceipts).values({ provider, digest, reference }).onConflictDoNothing();
	}
	return {
		httpStatus: HTTP_OK,
		body: { ok: true, state: outcome?.state ?? "unknown" },
		signed: true,
		activatedPaymentId: outcome?.state === "activated" ? outcome.payment.id : undefined,
	};
}

/** A refund's notification only makes Mentazia ask the provider where that refund stands. */
async function refundNotification(
	provider: string,
	refundId: string,
	digest: string,
	fetchImpl: FetchLike | undefined,
): Promise<WebhookOutcome> {
	const [payment] = await db
		.select()
		.from(mobileMoneyPayments)
		.where(and(eq(mobileMoneyPayments.provider, provider), eq(mobileMoneyPayments.refundReference, refundId)));
	if (!payment) {
		await journal({ kind: "webhook_received", actor: "webhook", provider, detail: { unknownRefund: true } });
		return { httpStatus: HTTP_OK, body: { ok: true, ignored: true }, signed: true };
	}
	await journal({
		kind: "webhook_received",
		actor: "webhook",
		provider,
		paymentId: payment.id,
		organizationId: payment.organizationId,
		detail: { refund: true },
	});
	const settled = await trackRefundOf(payment.id, { fetchImpl });
	if (settled) {
		await db.insert(mobileMoneyWebhookReceipts).values({ provider, digest, reference: refundId }).onConflictDoNothing();
	}
	return {
		httpStatus: HTTP_OK,
		body: { ok: true, state: settled ? "refund_settled" : "refund_pending" },
		signed: true,
	};
}
