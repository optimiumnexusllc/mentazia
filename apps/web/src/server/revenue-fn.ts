/**
 * The "AI revenue" page: figures for a period, the state of each source and their setup. Secrets (the Shopify
 * webhook secret) are written by organization admins only and never sent back, only a hint of their end.
 */

import { createServerFn } from "@tanstack/react-start";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { tl } from "@workspace/i18n";
import { collectSettings } from "@workspace/lib/ai-bots";
import {
	type CostRow,
	deleteCost,
	deleteManualRate,
	isCurrencyCode,
	listCosts,
	listManualRates,
	type ManualRate,
	type RevenueView,
	revenueSettingsFor,
	revenueView,
	saveCost,
	saveManualRate,
	setShopifySecret,
	syncGa4Revenue,
	updateRevenueSettings,
} from "@workspace/lib/revenue";
import { fxSource } from "@workspace/lib/revenue/nightly";
import { googleServiceAccount } from "@workspace/lib/search-engines/sync";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";
import { REVENUE_WINDOWS } from "@/lib/revenue-windows";
import { shopifyAddress } from "./revenue-webhooks";

const brandInput = z.object({ brandId: z.string() });
const MAX_SECRET = 200;
const MIN_SECRET = 16;
const MAX_RECIPIENTS = 10;
const MAX_EMAIL = 254;
const MAX_AMOUNT = 1e12;
const PERCENT = 100;
/** A calendar month: matches "2026-11", rejects "2026-13" and "2026-1". https://regex101.com/?regex=%5E%5Cd%7B4%7D-(0%5B1-9%5D%7C1%5B0-2%5D)%24 */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** A day as ISO writes it: matches "2026-11-30", rejects "30/11/2026". https://regex101.com/?regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function appBase(): string {
	const base = getEnv("APP_URL", DEFAULT_APP_URL);
	return base.endsWith("/") ? base.slice(0, -1) : base;
}

export interface RevenueSetup {
	canManage: boolean;
	webhookUrl: string | null;
	webhookHint: string;
	previousAddressUntil: string | null;
	ordersEndpoint: string;
	collectKeyHint: string | null;
	ga4ServiceAccount: string | null;
	fxSource: "ecb" | null;
	reportingCurrency: string;
	grossMarginPct: number | null;
	report: { recipients: string[]; locale: "fr" | "en"; lastMonth: string | null };
}

export interface RevenuePageData {
	view: RevenueView;
	setup: RevenueSetup;
	costs: CostRow[];
	manualRates: ManualRate[];
}

export const getRevenueFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			days: z.number().refine((n) => (REVENUE_WINDOWS as readonly number[]).includes(n)),
		}),
	)
	.handler(async ({ data }): Promise<RevenuePageData> => {
		const session = await requireBrandSession(data.brandId);
		const [view, settings, collect, canManage, costs, manualRates] = await Promise.all([
			revenueView(data.brandId, { days: data.days }),
			revenueSettingsFor(data.brandId),
			collectSettings(data.brandId),
			canManageBrand(session.user.id, data.brandId),
			listCosts(data.brandId),
			listManualRates(data.brandId),
		]);
		const base = appBase();
		return {
			view,
			setup: {
				canManage,
				...shopifyAddress(settings, canManage, base),
				ordersEndpoint: `${base}/api/collect/v1/orders`,
				collectKeyHint: collect.keyHint,
				ga4ServiceAccount: googleServiceAccount()?.clientEmail ?? null,
				fxSource: fxSource(),
				reportingCurrency: settings.reportingCurrency,
				grossMarginPct: settings.grossMarginPct,
				report: {
					recipients: canManage ? settings.reportRecipients : [],
					locale: settings.reportLocale === "en" ? "en" : "fr",
					lastMonth: settings.reportLastMonth,
				},
			},
			costs,
			manualRates,
		};
	});

export const saveShopifySecretFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), secret: z.string().trim().max(MAX_SECRET).nullable() }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		if (data.secret !== null && data.secret.length < MIN_SECRET) {
			throw new Error(
				tl(
					"Cette clé semble incomplète : copiez toute la clé affichée sous la liste des webhooks Shopify.",
					"This key looks incomplete: copy the whole key shown under Shopify’s webhook list.",
				),
			);
		}
		await setShopifySecret(data.brandId, data.secret || null);
		return { ok: true };
	});

export const saveRevenueSettingsFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			reportingCurrency: z.string().trim().toUpperCase().refine(isCurrencyCode),
			grossMarginPct: z.number().min(0).max(PERCENT).nullable(),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await updateRevenueSettings(data.brandId, {
			reportingCurrency: data.reportingCurrency,
			grossMarginPct: data.grossMarginPct,
		});
		return { ok: true };
	});

const amount = z.number().min(0).max(MAX_AMOUNT);

export const saveCostFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			month: z.string().regex(MONTH),
			currency: z.string().trim().toUpperCase().refine(isCurrencyCode),
			subscription: amount,
			services: amount,
			content: amount,
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		const { brandId, ...cost } = data;
		await saveCost(brandId, cost);
		return { ok: true };
	});

export const deleteCostFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), month: z.string().regex(MONTH) }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await deleteCost(data.brandId, data.month);
		return { ok: true };
	});

const rateKey = {
	brandId: z.string(),
	day: z.string().regex(DAY),
	base: z.string().trim().toUpperCase().refine(isCurrencyCode),
	quote: z.string().trim().toUpperCase().refine(isCurrencyCode),
};

export const saveManualRateFn = createServerFn({ method: "POST" })
	.validator(z.object({ ...rateKey, rate: z.number().positive().max(MAX_AMOUNT) }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		if (data.base === data.quote)
			throw new Error(tl("Choisissez deux devises différentes.", "Pick two different currencies."));
		const { brandId, ...rate } = data;
		await saveManualRate(brandId, rate);
		return { ok: true };
	});

export const deleteManualRateFn = createServerFn({ method: "POST" })
	.validator(z.object(rateKey))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		const { brandId, ...rate } = data;
		await deleteManualRate(brandId, rate);
		return { ok: true };
	});

export const saveRevenueReportFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			recipients: z.array(z.email().max(MAX_EMAIL)).max(MAX_RECIPIENTS),
			locale: z.enum(["fr", "en"]),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		const recipients = [...new Set(data.recipients.map((email) => email.trim().toLowerCase()))];
		await updateRevenueSettings(data.brandId, { reportRecipients: recipients, reportLocale: data.locale });
		return { ok: true };
	});

export const syncGa4RevenueFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`ga4-revenue:${data.brandId}`);
		return syncGa4Revenue(data.brandId, googleServiceAccount());
	});

const TEST_GAP_MS = 120_000;

/** Sends this month's report to the admin asking, whatever the recipient list says. */
export const sendRevenueReportTestFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
			throw new Error(
				tl("L’envoi d’e-mails n’est pas configuré sur ce serveur.", "E-mail sending is not set up on this server."),
			);
		}
		takeManualSlot(`revenue-report-test:${data.brandId}`, TEST_GAP_MS);
		const { sendRevenueReport } = await import("@workspace/deployment/revenue-report");
		const result = await sendRevenueReport(data.brandId, { test: [session.user.email] });
		return { sent: result.sent, to: session.user.email, month: result.month };
	});
