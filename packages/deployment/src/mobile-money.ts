/**
 * Mobile money around the payment itself: the receipt once a payment is
 * confirmed, the reminders before a prepaid period ends, and the worker's
 * reconciliation pass. Each e-mail is claimed before it is sent and released if
 * every send failed, so it goes out once and is retried on the next pass otherwise.
 */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { PREPAID_REMINDER_DAYS } from "@workspace/config/mobile-money";
import { ORG_ADMIN_ROLES } from "@workspace/config/roles";
import { orgSettingsPath } from "@workspace/lib/app-urls";
import { db } from "@workspace/lib/db/db";
import { member, organization, user } from "@workspace/lib/db/schema";
import { getOrgBillingState } from "@workspace/lib/entitlements";
import {
	type ConfirmOutcome,
	claimDueNotices,
	claimReceipt,
	claimUnsentReceipts,
	confirmPayment,
	type DueNotice,
	type FetchLike,
	journal,
	type PaymentRow,
	type ReconcileResult,
	reconcilePending,
	releaseNotice,
	releaseReceipt,
	withoutTrailingSlashes,
} from "@workspace/lib/mobile-money";
import { and, eq, inArray, or } from "drizzle-orm";
import { sendEmail } from "./email";
import type { EmailContent } from "./email-templates";
import { prepaidEndedEmail, prepaidReceiptEmail, prepaidReminderEmail } from "./mobile-money-email";

const [WEEK_DAYS, LAST_DAY] = PREPAID_REMINDER_DAYS;

function appUrl(): string {
	return withoutTrailingSlashes(getEnv("APP_URL", DEFAULT_APP_URL));
}

/** The page where an organization pays or renews by mobile money. */
export function mobileMoneyRenewUrl(organizationId: string): string {
	return `${appUrl()}/mobile-money?org=${encodeURIComponent(organizationId)}`;
}

/** The organization's admins, who may pay, and whoever started the payment. */
async function recipients(organizationId: string, payerUserId?: string | null): Promise<string[]> {
	const admins = and(eq(member.organizationId, organizationId), inArray(member.role, [...ORG_ADMIN_ROLES]));
	const rows = await db
		.select({ email: user.email })
		.from(member)
		.innerJoin(user, eq(member.userId, user.id))
		.where(
			payerUserId ? or(admins, and(eq(member.organizationId, organizationId), eq(member.userId, payerUserId))) : admins,
		);
	return [...new Set(rows.map((row) => row.email))];
}

async function orgOf(organizationId: string) {
	const [org] = await db
		.select({ id: organization.id, name: organization.name, slug: organization.slug })
		.from(organization)
		.where(eq(organization.id, organizationId))
		.limit(1);
	return org ?? null;
}

/** True when at least one recipient got it. */
async function deliver(to: string[], content: EmailContent, label: string): Promise<boolean> {
	const results = await Promise.allSettled(to.map((address) => sendEmail(address, content)));
	const failures = results.filter((result) => result.status === "rejected");
	failures.map((failure) => console.error(`[mobile-money] ${label} e-mail failed:`, failure.reason));
	return failures.length < results.length;
}

async function sendReceipt(payment: PaymentRow): Promise<boolean> {
	const org = payment.organizationId ? await orgOf(payment.organizationId) : null;
	if (!org || !payment.plan || !payment.months || !payment.periodEnd) return false;
	const to = await recipients(org.id, payment.createdByUserId);
	const content = prepaidReceiptEmail({
		orgName: org.name,
		plan: payment.plan,
		months: payment.months,
		amount: payment.amount,
		currency: payment.currency,
		provider: payment.provider,
		reference: payment.reference,
		paymentMethod: payment.paymentMethod,
		payerPhoneMasked: payment.payerPhoneMasked,
		paidAt: payment.activatedAt ?? new Date(),
		periodEnd: payment.periodEnd,
		url: `${appUrl()}${orgSettingsPath(org, "billing")}`,
	});
	const sent = to.length > 0 && (await deliver(to, content, "receipt"));
	if (sent) {
		await journal({
			kind: "receipt_sent",
			actor: "system",
			provider: payment.provider,
			paymentId: payment.id,
			organizationId: org.id,
		});
	}
	return sent;
}

async function sendClaimedReceipt(payment: PaymentRow): Promise<void> {
	const sent = await sendReceipt(payment).catch((error) => {
		console.error("[mobile-money] receipt failed", error);
		return false;
	});
	if (!sent) await releaseReceipt(payment.id);
}

/** Asks the provider, and e-mails the receipt when this call is the one that activated the payment. */
export async function confirmAndNotify(
	paymentId: string,
	options: { actor: string; fetchImpl?: FetchLike },
): Promise<ConfirmOutcome | null> {
	const outcome = await confirmPayment(paymentId, options);
	if (outcome?.state === "activated") await notifyActivated(paymentId);
	return outcome;
}

export async function notifyActivated(paymentId: string): Promise<void> {
	const claimed = await claimReceipt(paymentId);
	if (claimed) await sendClaimedReceipt(claimed);
}

function noticeContent(notice: DueNotice, orgName: string): EmailContent {
	const url = mobileMoneyRenewUrl(notice.organizationId);
	if (notice.kind === "ended") return prepaidEndedEmail({ orgName, url });
	const daysLeft = notice.kind === "reminder-1" ? LAST_DAY : WEEK_DAYS;
	return prepaidReminderEmail({ orgName, plan: notice.plan, periodEnd: notice.periodEnd, daysLeft, url });
}

/**
 * A reminder is pointless once a card subscription has taken over, and "your
 * paid period has ended" is only true when no paid plan has taken over.
 */
async function noticeStillTrue(notice: DueNotice): Promise<boolean> {
	const state = await getOrgBillingState(notice.organizationId, { mode: "cloud" });
	if (notice.kind === "ended") return state.entitlements.planKey === null || state.entitlements.planKey === "free";
	return (
		state.prepaid?.periodEnd.getTime() === notice.periodEnd.getTime() && state.entitlements.planKey === notice.plan
	);
}

async function sendNotice(notice: DueNotice): Promise<"sent" | "skipped" | "failed"> {
	const org = await orgOf(notice.organizationId);
	if (!org || !(await noticeStillTrue(notice))) return "skipped";
	const to = await recipients(org.id);
	const sent = to.length > 0 && (await deliver(to, noticeContent(notice, org.name), notice.kind));
	if (!sent) {
		await releaseNotice(notice);
		return "failed";
	}
	await journal({ kind: "reminder_sent", actor: "system", organizationId: org.id, detail: { notice: notice.kind } });
	return "sent";
}

export interface MobileMoneyMaintenanceResult extends ReconcileResult {
	receipts: number;
	notices: number;
}

export async function runMobileMoneyMaintenance(
	options: { now?: Date; fetchImpl?: FetchLike; sendEmails?: boolean } = {},
): Promise<MobileMoneyMaintenanceResult> {
	const now = options.now ?? new Date();
	const reconciled = await reconcilePending({ now, fetchImpl: options.fetchImpl });
	if (options.sendEmails === false) return { ...reconciled, receipts: 0, notices: 0 };
	const receipts = await claimUnsentReceipts(now);
	await Promise.all(receipts.map(sendClaimedReceipt));
	const notices = await claimDueNotices(now);
	const outcomes = await Promise.all(notices.map(sendNotice));
	return { ...reconciled, receipts: receipts.length, notices: outcomes.filter((outcome) => outcome === "sent").length };
}
