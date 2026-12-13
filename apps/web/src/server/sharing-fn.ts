/** Server-function wrappers for sharing and scheduled reports, kept apart so the browser graph never pulls in the database code. */
import { createServerFn } from "@tanstack/react-start";
import {
	type AccessLinkSummary,
	type ReportScheduleSettings,
	resubscribeRecipient,
	unsubscribeRecipient,
	verifyReportUnsubscribe,
} from "@workspace/lib/agency";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { verifyEmailToken } from "@workspace/lib/digest/token";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { MAX_PUBLIC_TOKEN_LENGTH, sharePeriodSchema } from "@/lib/share-periods";
import {
	createShareLink,
	readSharedDashboard,
	readSharingSettings,
	revokeShareLink,
	type SharedDashboardResult,
	type SharingSettings,
	saveSchedule,
	sendTestReport,
} from "@/server/sharing";

const brandInput = z.object({ brandId: z.string().min(1) });
const MAX_LABEL = 80;
const MAX_EXPIRY_DAYS = 730;
const MAX_RECIPIENTS = 10;

const MAX_EMAIL_LENGTH = 254;
const MAX_UNSUBSCRIBE_TOKEN = 600;

export const getSharingSettingsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<SharingSettings> => {
		const session = await requireBrandSession(data.brandId);
		return await readSharingSettings(data.brandId, await canManageBrand(session.user.id, data.brandId));
	});

export const createShareLinkFn = createServerFn({ method: "POST" })
	.validator(
		brandInput.extend({
			kind: z.enum(["dashboard", "feed"]),
			label: z.string().trim().max(MAX_LABEL),
			expiresInDays: z.number().int().min(1).max(MAX_EXPIRY_DAYS).nullable(),
		}),
	)
	.handler(async ({ data }): Promise<{ link: AccessLinkSummary; url: string }> => {
		const session = await requireBrandAdmin(data.brandId);
		return await createShareLink(data.brandId, session.user.id, data);
	});

export const revokeShareLinkFn = createServerFn({ method: "POST" })
	.validator(brandInput.extend({ linkId: z.string().uuid() }))
	.handler(async ({ data }): Promise<{ ok: true }> => {
		await requireBrandAdmin(data.brandId);
		await revokeShareLink(data.brandId, data.linkId);
		return { ok: true };
	});

export const saveReportScheduleFn = createServerFn({ method: "POST" })
	.validator(
		brandInput.extend({
			enabled: z.boolean(),
			frequency: z.enum(["monthly", "weekly"]),
			locale: z.enum(["fr", "en"]),
			recipients: z.array(z.string().trim().toLowerCase().email().max(MAX_EMAIL_LENGTH)).max(MAX_RECIPIENTS),
		}),
	)
	.handler(async ({ data }): Promise<ReportScheduleSettings> => {
		await requireBrandAdmin(data.brandId);
		const { brandId, ...input } = data;
		return await saveSchedule(brandId, input);
	});

/** Goes to the person clicking, never to the client, so a test can't surprise anyone. */
export const sendTestReportFn = createServerFn({ method: "POST" })
	.validator(brandInput.extend({ frequency: z.enum(["monthly", "weekly"]), locale: z.enum(["fr", "en"]) }))
	.handler(async ({ data }): Promise<{ sentTo: string }> => {
		const session = await requireBrandWrite(data.brandId);
		await sendTestReport(data.brandId, session.user.email, data);
		return { sentTo: session.user.email };
	});

export const getSharedDashboardFn = createServerFn({ method: "GET" })
	.validator(z.object({ token: z.string().max(MAX_PUBLIC_TOKEN_LENGTH), days: sharePeriodSchema }))
	.handler(async ({ data }): Promise<SharedDashboardResult> => {
		return await readSharedDashboard(data.token, data.days);
	});

const unsubscribeToken = z.object({ token: z.string().min(10).max(MAX_UNSUBSCRIBE_TOKEN) });

export type UnsubscribeTokenKind = { kind: "digest" } | { kind: "report"; brandName: string } | { kind: "invalid" };

/** Which list an unsubscribe link belongs to, so the confirmation page says what the person is leaving. */
export const describeUnsubscribeTokenFn = createServerFn({ method: "GET" })
	.validator(unsubscribeToken)
	.handler(async ({ data }): Promise<UnsubscribeTokenKind> => {
		if (verifyEmailToken("unsubscribe-digest", data.token)) return { kind: "digest" };
		const report = verifyReportUnsubscribe(data.token);
		if (!report) return { kind: "invalid" };
		const [brand] = await db.select({ name: brands.name }).from(brands).where(eq(brands.id, report.brandId)).limit(1);
		return brand ? { kind: "report", brandName: brand.name } : { kind: "invalid" };
	});

export const setReportSubscriptionByTokenFn = createServerFn({ method: "POST" })
	.validator(unsubscribeToken.extend({ subscribe: z.boolean() }))
	.handler(async ({ data }): Promise<{ ok: boolean }> => {
		const report = verifyReportUnsubscribe(data.token);
		if (!report) return { ok: false };
		if (data.subscribe) {
			await resubscribeRecipient(report.brandId, report.email);
			return { ok: true };
		}
		return { ok: await unsubscribeRecipient(report.brandId, report.email) };
	});
