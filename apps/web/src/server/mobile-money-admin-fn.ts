/**
 * /admin/billing/mobile-money: instance administrators only. Secrets go in and
 * never come back out (the hint is all that is returned). Every action that
 * touches money or the payment setup asks for a typed confirmation, stricter in
 * live mode, and lands in the journal with who did it. "Live" is always worked
 * out on the server from the keys, never taken from the form.
 */

import { createServerFn } from "@tanstack/react-start";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { isMobileMoneyProviderId, type MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { notifyActivated } from "@workspace/deployment/mobile-money";
import { db } from "@workspace/lib/db/db";
import { mobileMoneyPayments } from "@workspace/lib/db/schema-mobile-money";
import {
	activateManually,
	checkPaymentNow,
	type JournalItem,
	listPayments,
	listProviderConfigs,
	modeAfterSave,
	type PaymentListItem,
	type ProviderConfigView,
	paymentJournal,
	paymentsCsv,
	recentJournal,
	recordOfflineRefund,
	refundPayment,
	refundSupported,
	rotateWebhookToken,
	saveProviderConfig,
	setProviderEnabled,
	startTestPayment,
	storedProviderMode,
	testProviderConfig,
	withoutTrailingSlashes,
} from "@workspace/lib/mobile-money";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { isAdmin, requireAuthSession } from "@/lib/auth/helpers";

async function requireAdmin() {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return session;
}

const MAX_SECRET = 300;
const MAX_TEXT = 500;
const MIN_TEST_AMOUNT = 100;
const MAX_TEST_AMOUNT = 5_000;
const COUNTRY_CODE_LENGTH = 2;
const AMOUNT_STEP = 5;
const MAX_FILTER = 30;
const MAX_COUNTRIES = 20;
const MAX_TEST_ORGANIZATIONS = 20;
const MAX_ID = 200;

const providerSchema = z.string().refine(isMobileMoneyProviderId, { message: "Unknown provider" });
const paymentIdSchema = z.string().uuid();
const confirmSchema = z.string().max(MAX_TEXT).optional();
/** An end date for the prepaid period typed by the administrator, when the value to take back cannot be computed. */
const revokeUntilSchema = z.string().date().nullable().optional();

function revokeUntil(value: string | null | undefined): Date | null {
	return value ? new Date(`${value}T23:59:59Z`) : null;
}

async function isLive(provider: MobileMoneyProviderId): Promise<boolean> {
	return (await storedProviderMode(provider)) === "live";
}

/** What the administrator must type: the provider's id, or in live mode "LIVE " and the id. */
export function expectedConfirmation(subject: string, live: boolean): string {
	return live ? `LIVE ${subject}` : subject;
}

function assertConfirmed(typed: string | undefined, subject: string, live: boolean): void {
	if ((typed ?? "").trim() !== expectedConfirmation(subject, live)) throw new Error("confirmation_mismatch");
}

function webhookUrl(config: ProviderConfigView): string | null {
	if (!config.webhookToken) return null;
	const base = withoutTrailingSlashes(getEnv("APP_URL", DEFAULT_APP_URL));
	return `${base}/api/mobile-money/webhook/${config.provider}/${config.webhookToken}`;
}

export interface AdminProviderView extends Omit<ProviderConfigView, "webhookToken"> {
	webhookUrl: string | null;
	refundApi: boolean;
}

export interface MobileMoneyAdminView {
	providers: AdminProviderView[];
	payments: (PaymentListItem & { refundApi: boolean })[];
	journal: (JournalItem & { provider: string | null })[];
}

const filtersSchema = z.object({
	status: z.string().max(MAX_FILTER).optional(),
	provider: z.string().max(MAX_FILTER).optional(),
});

function providerView(config: ProviderConfigView): AdminProviderView {
	const { webhookToken: _token, ...rest } = config;
	return { ...rest, webhookUrl: webhookUrl(config), refundApi: refundSupported(config.provider) };
}

export const getMobileMoneyAdminFn = createServerFn({ method: "GET" })
	.validator(filtersSchema)
	.handler(async ({ data }): Promise<MobileMoneyAdminView> => {
		await requireAdmin();
		const [configs, payments, journal] = await Promise.all([
			listProviderConfigs(),
			listPayments(data),
			recentJournal(),
		]);
		return {
			providers: configs.map(providerView),
			payments: payments.map((payment) => ({ ...payment, refundApi: refundSupported(payment.provider) })),
			journal,
		};
	});

export const saveMobileMoneyProviderFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			provider: providerSchema,
			mode: z.enum(["test", "live"]),
			countries: z.array(z.string().length(COUNTRY_CODE_LENGTH)).max(MAX_COUNTRIES),
			credentials: z.record(z.string(), z.string().max(MAX_SECRET)).nullable(),
			testOrganizationIds: z.array(z.string().max(MAX_ID)).max(MAX_TEST_ORGANIZATIONS).optional(),
			confirmText: confirmSchema,
		}),
	)
	.handler(async ({ data }): Promise<AdminProviderView> => {
		const session = await requireAdmin();
		const provider = data.provider as MobileMoneyProviderId;
		// A live Flutterwave key under a "test" choice is still live: the confirmation follows the key.
		const mode = modeAfterSave(provider, data.credentials, data.mode, await storedProviderMode(provider));
		assertConfirmed(data.confirmText, data.provider, mode === "live");
		const result = await saveProviderConfig({
			provider,
			mode: data.mode,
			countries: data.countries,
			credentials: data.credentials,
			testOrganizationIds: data.testOrganizationIds,
			actor: session.user.id,
		});
		if (!result.ok) throw new Error(result.error);
		return providerView(result.config);
	});

export const testMobileMoneyProviderFn = createServerFn({ method: "POST" })
	.validator(z.object({ provider: providerSchema }))
	.handler(async ({ data }): Promise<AdminProviderView> => {
		const session = await requireAdmin();
		return providerView(await testProviderConfig(data.provider as MobileMoneyProviderId, session.user.id));
	});

export const setMobileMoneyProviderEnabledFn = createServerFn({ method: "POST" })
	.validator(z.object({ provider: providerSchema, enabled: z.boolean(), confirmText: confirmSchema }))
	.handler(async ({ data }): Promise<AdminProviderView> => {
		const session = await requireAdmin();
		const provider = data.provider as MobileMoneyProviderId;
		// Switching off stops customers' payments too: confirmed like switching on.
		assertConfirmed(data.confirmText, data.provider, await isLive(provider));
		const result = await setProviderEnabled(provider, data.enabled, session.user.id);
		if (!result.ok) throw new Error(result.error);
		return providerView(result.config);
	});

export const rotateMobileMoneyWebhookFn = createServerFn({ method: "POST" })
	.validator(z.object({ provider: providerSchema, confirmText: z.string().max(MAX_TEXT).optional() }))
	.handler(async ({ data }): Promise<AdminProviderView> => {
		const session = await requireAdmin();
		assertConfirmed(data.confirmText, data.provider, false);
		return providerView(await rotateWebhookToken(data.provider as MobileMoneyProviderId, session.user.id));
	});

export const checkMobileMoneyPaymentFn = createServerFn({ method: "POST" })
	.validator(z.object({ paymentId: paymentIdSchema }))
	.handler(async ({ data }): Promise<{ state: string; message?: string }> => {
		const session = await requireAdmin();
		const outcome = await checkPaymentNow(data.paymentId, `admin:${session.user.id}`);
		if (outcome?.state === "activated") await notifyActivated(data.paymentId);
		return { state: outcome?.state ?? "not_found", message: outcome?.state === "error" ? outcome.message : undefined };
	});

async function paymentMode(paymentId: string): Promise<{ reference: string; live: boolean }> {
	const [row] = await db
		.select({ reference: mobileMoneyPayments.reference, mode: mobileMoneyPayments.mode })
		.from(mobileMoneyPayments)
		.where(eq(mobileMoneyPayments.id, paymentId));
	if (!row) throw new Error("payment_not_found");
	return { reference: row.reference, live: row.mode === "live" };
}

export const activateMobileMoneyPaymentFn = createServerFn({ method: "POST" })
	.validator(
		z.object({ paymentId: paymentIdSchema, reason: z.string().max(MAX_TEXT), confirmText: z.string().max(MAX_TEXT) }),
	)
	.handler(async ({ data }): Promise<{ state: string }> => {
		const session = await requireAdmin();
		const { reference, live } = await paymentMode(data.paymentId);
		assertConfirmed(data.confirmText, reference, live);
		const outcome = await activateManually(data.paymentId, `admin:${session.user.id}`, data.reason);
		if (outcome.state === "activated") await notifyActivated(data.paymentId);
		return { state: outcome.state };
	});

export const refundMobileMoneyPaymentFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			paymentId: paymentIdSchema,
			revoke: z.boolean(),
			revokeUntil: revokeUntilSchema,
			confirmText: z.string().max(MAX_TEXT),
		}),
	)
	.handler(async ({ data }) => {
		const session = await requireAdmin();
		const { reference, live } = await paymentMode(data.paymentId);
		assertConfirmed(data.confirmText, reference, live);
		const result = await refundPayment({
			paymentId: data.paymentId,
			actor: `admin:${session.user.id}`,
			revoke: data.revoke,
			revokeUntil: revokeUntil(data.revokeUntil),
		});
		if (!result.ok) throw new Error(result.error);
		return result;
	});

export const recordMobileMoneyRefundFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			paymentId: paymentIdSchema,
			reference: z.string().min(1).max(MAX_TEXT),
			revoke: z.boolean(),
			revokeUntil: revokeUntilSchema,
			confirmText: z.string().max(MAX_TEXT),
		}),
	)
	.handler(async ({ data }) => {
		const session = await requireAdmin();
		const { reference, live } = await paymentMode(data.paymentId);
		assertConfirmed(data.confirmText, reference, live);
		const result = await recordOfflineRefund({
			paymentId: data.paymentId,
			actor: `admin:${session.user.id}`,
			reference: data.reference,
			revoke: data.revoke,
			revokeUntil: revokeUntil(data.revokeUntil),
		});
		if (!result.ok) throw new Error(result.error);
		return result;
	});

export const getMobileMoneyPaymentJournalFn = createServerFn({ method: "GET" })
	.validator(z.object({ paymentId: paymentIdSchema }))
	.handler(async ({ data }): Promise<JournalItem[]> => {
		await requireAdmin();
		return paymentJournal(data.paymentId);
	});

export const exportMobileMoneyCsvFn = createServerFn({ method: "GET" })
	.validator(filtersSchema)
	.handler(async ({ data }): Promise<string> => {
		await requireAdmin();
		return paymentsCsv(await listPayments(data));
	});

export const startMobileMoneyTestPaymentFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			provider: providerSchema,
			country: z.string().length(COUNTRY_CODE_LENGTH),
			amount: z
				.number()
				.int()
				.min(MIN_TEST_AMOUNT)
				.max(MAX_TEST_AMOUNT)
				.refine((value) => value % AMOUNT_STEP === 0, { message: "Multiple of 5" }),
			confirmText: confirmSchema,
		}),
	)
	.handler(async ({ data }): Promise<{ url: string; paymentId: string }> => {
		const session = await requireAdmin();
		const provider = data.provider as MobileMoneyProviderId;
		// On a live account this takes real money from the administrator's wallet.
		assertConfirmed(data.confirmText, data.provider, await isLive(provider));
		const result = await startTestPayment({
			provider,
			amount: data.amount,
			country: data.country.toUpperCase(),
			actor: `admin:${session.user.id}`,
			customer: { email: session.user.email, name: session.user.name || "Mentazia" },
			appUrl: getEnv("APP_URL", DEFAULT_APP_URL),
		});
		if (!result.ok) throw new Error(result.message ?? result.error);
		return { url: result.url, paymentId: result.paymentId };
	});
