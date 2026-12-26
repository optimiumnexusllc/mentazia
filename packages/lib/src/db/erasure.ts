/**
 * Erasing an organization for good, as the privacy policy promises once an
 * account is closed. Everything about its brands goes; the accounting records
 * stay (Mobile Money payments and Stripe events lose their link to it), and so
 * does the security log entry that says who erased it.
 */

import { and, eq, inArray, isNotNull, notInArray, or } from "drizzle-orm";
import { stillPayable } from "../mobile-money/payments";
import { securityEventRow } from "../security/audit";
import { db } from "./db";
import type { DbConnection } from "./db-connection";
import {
	brandOpportunities,
	brands,
	citations,
	competitors,
	organization,
	organizationSettings,
	promptRuns,
	prompts,
	ssoProvider,
	subscription,
	usageEvents,
} from "./schema";
import { mobileMoneyPayments } from "./schema-mobile-money";
import { securityEvents } from "./schema-security";

/** Stripe statuses after which nothing is billed again. */
const ENDED_SUBSCRIPTION_STATUSES = ["canceled", "incomplete_expired"];

export class OrganizationNotFoundError extends Error {}

type ErasureBlock = "payment-pending" | "stripe-unavailable";

export class ErasureBlockedError extends Error {
	constructor(readonly reason: ErasureBlock) {
		super(`Organization erasure blocked: ${reason}`);
	}
}

export interface ErasureActor {
	userId: string | null;
	email: string | null;
	/** Who asked: the organization's owner, an instance admin, or an operator's script. */
	as: "owner" | "platform-admin" | "operator";
	ipAddress?: string | null;
	userAgent?: string | null;
}

export interface EraseOrganizationDeps {
	/** Ends a Stripe subscription at once; null where the deployment has no Stripe key. */
	cancelStripeSubscription: ((stripeSubscriptionId: string) => Promise<void>) | null;
	/** Expires the customer's open Checkout sessions, which could otherwise still be paid afterwards. */
	expireCheckoutSessions?: (stripeCustomerId: string) => Promise<void>;
	/** Stops the prompts' schedules before their rows go. */
	removePromptSchedules?: (promptIds: string[]) => Promise<void>;
	conn?: typeof db;
}

export interface ErasureSummary {
	organizationId: string;
	brands: number;
	prompts: number;
	runs: number;
	cancelledSubscriptions: string[];
	keptPayments: number;
}

/**
 * Deletes brands and everything under them. Five tables point at brands,
 * prompts or runs without a cascade, so they go first, in dependency order.
 */
export async function deleteBrands(conn: DbConnection, brandIds: string[]): Promise<{ prompts: number; runs: number }> {
	if (brandIds.length === 0) return { prompts: 0, runs: 0 };
	// The worker's inserts under these rows take a key-share lock on them: they wait for this
	// transaction and then fail, instead of landing between two deletes and breaking the next one.
	await conn.select({ id: brands.id }).from(brands).where(inArray(brands.id, brandIds)).for("update");
	await conn.select({ id: prompts.id }).from(prompts).where(inArray(prompts.brandId, brandIds)).for("update");
	await conn.delete(citations).where(inArray(citations.brandId, brandIds));
	const runs = await conn.delete(promptRuns).where(inArray(promptRuns.brandId, brandIds));
	const deletedPrompts = await conn.delete(prompts).where(inArray(prompts.brandId, brandIds));
	await conn.delete(competitors).where(inArray(competitors.brandId, brandIds));
	await conn.delete(brandOpportunities).where(inArray(brandOpportunities.brandId, brandIds));
	await conn.delete(brands).where(inArray(brands.id, brandIds));
	return { prompts: deletedPrompts.rowCount ?? 0, runs: runs.rowCount ?? 0 };
}

async function liveSubscriptions(conn: typeof db, organizationId: string): Promise<string[]> {
	const rows = await conn
		.select({ id: subscription.stripeSubscriptionId })
		.from(subscription)
		.where(
			and(
				eq(subscription.referenceId, organizationId),
				isNotNull(subscription.stripeSubscriptionId),
				notInArray(subscription.status, ENDED_SUBSCRIPTION_STATUSES),
			),
		);
	return rows.flatMap((row) => (row.id ? [row.id] : []));
}

/** A payment the provider may still confirm, or one an administrator has yet to settle, would lose its organization. */
async function assertNoPendingPayment(conn: typeof db, organizationId: string): Promise<void> {
	const [pending] = await conn
		.select({ id: mobileMoneyPayments.id })
		.from(mobileMoneyPayments)
		.where(
			and(
				eq(mobileMoneyPayments.organizationId, organizationId),
				or(stillPayable(new Date()), eq(mobileMoneyPayments.status, "review")),
			),
		)
		.limit(1);
	if (pending) throw new ErasureBlockedError("payment-pending");
}

/**
 * Stripe is asked first and outside the transaction: an erasure that fails
 * after it leaves a cancelled subscription, which a retry finishes; the other
 * order could leave a customer billed for an account that no longer exists.
 */
export async function eraseOrganization(
	organizationId: string,
	actor: ErasureActor,
	deps: EraseOrganizationDeps,
): Promise<ErasureSummary> {
	const conn = deps.conn ?? db;
	const [org] = await conn
		.select({ id: organization.id, name: organization.name, stripeCustomerId: organization.stripeCustomerId })
		.from(organization)
		.where(eq(organization.id, organizationId));
	if (!org) throw new OrganizationNotFoundError(organizationId);
	await assertNoPendingPayment(conn, organizationId);

	const subscriptions = await liveSubscriptions(conn, organizationId);
	if (subscriptions.length > 0 && !deps.cancelStripeSubscription) throw new ErasureBlockedError("stripe-unavailable");
	const cancel = deps.cancelStripeSubscription;
	if (cancel) await Promise.all(subscriptions.map((id) => cancel(id)));
	if (org.stripeCustomerId) await deps.expireCheckoutSessions?.(org.stripeCustomerId);

	const brandIds = (
		await conn.select({ id: brands.id }).from(brands).where(eq(brands.organizationId, organizationId))
	).map((row) => row.id);
	const promptIds =
		brandIds.length === 0
			? []
			: (await conn.select({ id: prompts.id }).from(prompts).where(inArray(prompts.brandId, brandIds))).map(
					(row) => row.id,
				);
	if (promptIds.length > 0) await deps.removePromptSchedules?.(promptIds);

	return conn.transaction(async (tx) => {
		const removed = await deleteBrands(tx, brandIds);
		await tx.delete(organizationSettings).where(eq(organizationSettings.organizationId, organizationId));
		await tx.delete(usageEvents).where(eq(usageEvents.organizationId, organizationId));
		await tx.delete(ssoProvider).where(eq(ssoProvider.organizationId, organizationId));
		const kept = await tx
			.select({ id: mobileMoneyPayments.id })
			.from(mobileMoneyPayments)
			.where(eq(mobileMoneyPayments.organizationId, organizationId));
		await tx.delete(organization).where(eq(organization.id, organizationId));
		const summary: ErasureSummary = {
			organizationId,
			brands: brandIds.length,
			prompts: removed.prompts,
			runs: removed.runs,
			cancelledSubscriptions: subscriptions,
			keptPayments: kept.length,
		};
		await tx.insert(securityEvents).values(
			securityEventRow({
				action: "org.erased",
				actorUserId: actor.userId,
				actorEmail: actor.email,
				organizationId,
				targetType: "organization",
				targetId: organizationId,
				targetLabel: org.name,
				ipAddress: actor.ipAddress,
				userAgent: actor.userAgent,
				details: {
					as: actor.as,
					brands: summary.brands,
					prompts: summary.prompts,
					runs: summary.runs,
					cancelledSubscriptions: subscriptions,
					keptPayments: summary.keptPayments,
				},
			}),
		);
		return summary;
	});
}
