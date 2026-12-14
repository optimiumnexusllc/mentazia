/**
 * Stripe includes a previous status only when the status changed, so routine
 * updates send nothing. Stripe re-delivers an event until it gets a 2xx, and
 * during a webhook rotation both endpoints receive it, so each notice is keyed
 * on the event id and claimed in billing_alerts before it is sent: one e-mail
 * per event, however many deliveries.
 */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { PAST_DUE_GRACE_DAYS } from "@workspace/config/plans";
import { ORG_ADMIN_ROLES } from "@workspace/config/roles";
import { orgSettingsPath } from "@workspace/lib/app-urls";
import { claimEmailKey, confirmEmailKey, releaseEmailKey } from "@workspace/lib/billing/alerts";
import { db } from "@workspace/lib/db/db";
import { member, organization, user } from "@workspace/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { sendEmail } from "../email";
import {
	type EmailContent,
	paymentFailedEmail,
	paymentRecoveredEmail,
	subscriptionEndedEmail,
} from "../email-templates";

export type DunningNotice = "payment-failed" | "payment-recovered" | "subscription-ended";

/** `previousStatus` is undefined when the status did not change. */
export function dunningNoticeForStatusChange(previousStatus: string | undefined, status: string): DunningNotice | null {
	if (!previousStatus || previousStatus === status) return null;
	if (status === "past_due") return "payment-failed";
	if (status === "active" && (previousStatus === "past_due" || previousStatus === "unpaid")) {
		return "payment-recovered";
	}
	// Stripe accounts configured to mark exhausted retries unpaid (rather than
	// cancel) end the subscription through an update, not a deleted event.
	if (status === "unpaid") return "subscription-ended";
	return null;
}

/** Billing email goes to whoever could act on it — the same roles that may manage the plan. */
async function billingRecipients(organizationId: string): Promise<string[]> {
	const rows = await db
		.select({ email: user.email })
		.from(member)
		.innerJoin(user, eq(member.userId, user.id))
		.where(and(eq(member.organizationId, organizationId), inArray(member.role, [...ORG_ADMIN_ROLES])));
	return [...new Set(rows.map((row) => row.email))];
}

export interface DunningDeps {
	send?: (to: string, content: EmailContent) => Promise<void>;
}

export async function sendDunningNotice(
	organizationId: string,
	notice: DunningNotice,
	eventId: string,
	deps: DunningDeps = {},
): Promise<void> {
	const key = `dunning:${eventId}:${notice}`;
	if (!(await claimEmailKey(key, `dunning-${notice}`))) return;
	try {
		const delivered = await deliverDunningNotice(organizationId, notice, deps.send ?? sendEmail);
		await (delivered === 0 ? releaseEmailKey(key) : confirmEmailKey(key, Math.max(delivered, 0)));
	} catch (error) {
		await releaseEmailKey(key);
		throw error;
	}
}

/** The number of recipients reached; -1 when there is nobody to tell (nothing to retry). */
async function deliverDunningNotice(
	organizationId: string,
	notice: DunningNotice,
	send: NonNullable<DunningDeps["send"]>,
): Promise<number> {
	// Defaulted, so a missing APP_URL shows on the env-validation page, not as broken emailed links.
	const appUrl = getEnv("APP_URL", DEFAULT_APP_URL).replace(/\/+$/, "");
	const [[org], recipients] = await Promise.all([
		db
			.select({ name: organization.name, slug: organization.slug })
			.from(organization)
			.where(eq(organization.id, organizationId))
			.limit(1),
		billingRecipients(organizationId),
	]);
	if (!org || recipients.length === 0) return -1;

	const url = `${appUrl}${orgSettingsPath(org, "billing")}`;
	const content: EmailContent =
		notice === "payment-failed"
			? paymentFailedEmail({ orgName: org.name, graceDays: PAST_DUE_GRACE_DAYS, url })
			: notice === "payment-recovered"
				? paymentRecoveredEmail({ orgName: org.name, url })
				: subscriptionEndedEmail({ orgName: org.name, url });

	// One recipient's failure shouldn't block the rest.
	const results = await Promise.allSettled(recipients.map((to) => send(to, content)));
	for (const result of results) {
		if (result.status === "rejected") {
			console.error(`[billing] dunning email (${notice}) failed for org ${organizationId}:`, result.reason);
		}
	}
	return results.filter((result) => result.status === "fulfilled").length;
}
