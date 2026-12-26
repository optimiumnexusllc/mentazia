import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { collectSignals } from "../kit/collect";
import { db } from "./db";
import { deleteBrands, ErasureBlockedError, eraseOrganization } from "./erasure";
import {
	brandOpportunities,
	brands,
	citations,
	competitors,
	member,
	organization,
	organizationSettings,
	promptRuns,
	prompts,
	runMentions,
	subscription,
	usageEvents,
	user,
} from "./schema";
import { accuracyErrorOccurrences, accuracyErrors } from "./schema-facts";
import { mobileMoneyPayments, prepaidPlans } from "./schema-mobile-money";
import { securityEvents } from "./schema-security";

const TAG_CHARS = 8;
const tag = randomUUID().slice(0, TAG_CHARS);
const NOW = new Date();
const DAY_MS = 86_400_000;
const THIRD_PARTY_PAGES = 250;
const OWN_CITATION_INDEX = 9;
const PAYMENT_XOF = 15_000;
/** The settled payment, the one left pending by the second test and the failed one of the third. */
const KEPT_PAYMENTS = 3;
const createdOrgs: string[] = [];
const createdUsers: string[] = [];
const paymentIds: string[] = [];

async function seedOrganization(label: string) {
	const orgId = `${label}-${tag}`;
	const brandId = `${label}-brand-${tag}`;
	createdOrgs.push(orgId);
	await db.insert(organization).values({ id: orgId, name: `Org ${label}`, slug: orgId, createdAt: NOW });
	await db.insert(brands).values({
		id: brandId,
		organizationId: orgId,
		name: `Brand ${label}`,
		website: `https://${label}-${tag}.example`,
		onboarded: true,
	});
	const [prompt] = await db
		.insert(prompts)
		.values({ brandId, value: `best ${label}` })
		.returning();
	return { orgId, brandId, promptId: prompt.id };
}

async function insertRun(brandId: string, promptId: string, createdAt = NOW) {
	const [run] = await db
		.insert(promptRuns)
		.values({ promptId, brandId, model: "chatgpt", version: "1", webSearchEnabled: true, rawOutput: {}, createdAt })
		.returning();
	return run;
}

afterAll(async () => {
	const orgBrands = await db.select({ id: brands.id }).from(brands).where(inArray(brands.organizationId, createdOrgs));
	const ids = orgBrands.map((row) => row.id);
	if (ids.length > 0) {
		await db.delete(citations).where(inArray(citations.brandId, ids));
		await db.delete(promptRuns).where(inArray(promptRuns.brandId, ids));
		await db.delete(prompts).where(inArray(prompts.brandId, ids));
		await db.delete(competitors).where(inArray(competitors.brandId, ids));
		await db.delete(brandOpportunities).where(inArray(brandOpportunities.brandId, ids));
		await db.delete(brands).where(inArray(brands.id, ids));
	}
	await db.delete(organizationSettings).where(inArray(organizationSettings.organizationId, createdOrgs));
	await db.delete(usageEvents).where(inArray(usageEvents.organizationId, createdOrgs));
	await db.delete(subscription).where(inArray(subscription.referenceId, createdOrgs));
	await db.delete(securityEvents).where(inArray(securityEvents.organizationId, createdOrgs));
	if (paymentIds.length > 0) await db.delete(mobileMoneyPayments).where(inArray(mobileMoneyPayments.id, paymentIds));
	await db.delete(organization).where(inArray(organization.id, createdOrgs));
	if (createdUsers.length > 0) await db.delete(user).where(inArray(user.id, createdUsers));
});

describe("the schema's indexes", () => {
	it("serves run deletion, a brand's period of runs and the admin views, and enforces one membership per user", async () => {
		const rows = await db.execute<{ indexname: string; indexdef: string }>(
			sql`select indexname, indexdef from pg_indexes where schemaname = 'public'`,
		);
		const defs = new Map(rows.rows.map((row) => [row.indexname, row.indexdef]));
		expect(defs.get("accuracy_error_occurrences_run_idx")).toContain("(run_id)");
		expect(defs.get("prompt_runs_brand_id_created_at_idx")).toContain("(brand_id, created_at)");
		expect(defs.get("idx_prompt_runs_admin")).toContain("(created_at) INCLUDE (brand_id)");
		expect(defs.get("billing_events_subscription_idx")).toContain("(stripe_subscription_id)");
		expect(defs.get("member_organization_id_user_id_uidx")).toContain("CREATE UNIQUE INDEX");
		expect(defs.get("member_organization_id_user_id_uidx")).toContain("(organization_id, user_id)");
		expect(defs.get("subscription_reference_id_idx")).toContain("(reference_id)");
		expect(defs.has("prompt_runs_created_at_idx")).toBe(false);
	});

	it("keeps prompt_runs append-only", async () => {
		const { brandId, promptId } = await seedOrganization("append");
		const run = await insertRun(brandId, promptId);
		await expect(db.update(promptRuns).set({ model: "other" }).where(eq(promptRuns.id, run.id))).rejects.toThrow();
	});
});

describe("the brand's own cited pages", () => {
	it("are found even when more than 200 other pages are cited more often", async () => {
		const { brandId, promptId } = await seedOrganization("kit");
		const run = await insertRun(brandId, promptId, new Date(NOW.getTime() - DAY_MS));
		const thirdParty = Array.from({ length: THIRD_PARTY_PAGES }, (_, index) => index).flatMap((index) =>
			[0, 1].map((copy) => ({
				promptRunId: run.id,
				promptId,
				brandId,
				model: "chatgpt",
				url: `https://media${index}.example/article`,
				domain: `media${index}.example`,
				citationIndex: copy,
				createdAt: run.createdAt,
			})),
		);
		const own = {
			promptRunId: run.id,
			promptId,
			brandId,
			model: "chatgpt",
			url: `https://www.kit-${tag}.example/tarifs`,
			domain: `www.kit-${tag}.example`,
			citationIndex: OWN_CITATION_INDEX,
			createdAt: run.createdAt,
		};
		const lookalike = { ...own, url: `https://notkit-${tag}.example/`, domain: `notkit-${tag}.example` };
		await db.insert(citations).values([...thirdParty, own, lookalike]);

		const signals = await collectSignals(brandId, {} as never, {
			audit: async () => null,
			citedDomains: async () => [],
			sitemap: async () => [],
			fetchPage: async () => null,
			wikidata: async () => ({}),
			now: NOW,
		});
		expect(signals.ownCitedPages).toEqual([{ url: own.url, citations: 1 }]);
	});
});

describe("deleting brands while the worker writes", () => {
	it("holds the worker's new answer back until the deletion commits, then refuses it", async () => {
		const { brandId, promptId } = await seedOrganization("racing");
		let racer: Promise<unknown> | undefined;
		await db.transaction(async (tx) => {
			// The worker records an answer right after the deletion removed the brand's runs.
			const racing = new Proxy(tx, {
				get(target, prop, receiver) {
					if (prop !== "delete") return Reflect.get(target, prop, receiver);
					return (table: unknown) => {
						if (table !== prompts || racer) return target.delete(table as typeof prompts);
						racer = insertRun(brandId, promptId).catch((error: unknown) => error);
						return {
							where: async (condition: Parameters<ReturnType<typeof target.delete>["where"]>[0]) => {
								await Promise.race([racer, new Promise((resolve) => setTimeout(resolve, 500))]);
								return target.delete(prompts).where(condition);
							},
						};
					};
				},
			});
			await deleteBrands(racing as typeof tx, [brandId]);
		});
		expect(await racer).toBeInstanceOf(Error);
		expect(await db.select().from(brands).where(eq(brands.id, brandId))).toEqual([]);
		expect(await db.select().from(promptRuns).where(eq(promptRuns.brandId, brandId))).toEqual([]);
	});
});

describe("erasing an organization", () => {
	async function seedFullOrganization(label: string) {
		const seeded = await seedOrganization(label);
		const { orgId, brandId, promptId } = seeded;
		const run = await insertRun(brandId, promptId);
		await db.insert(runMentions).values({ runId: run.id, brandMentioned: true });
		await db.insert(citations).values({
			promptRunId: run.id,
			promptId,
			brandId,
			model: "chatgpt",
			url: "https://media.example/a",
			domain: "media.example",
			citationIndex: 0,
			createdAt: run.createdAt,
		});
		const [error] = await db
			.insert(accuracyErrors)
			.values({
				brandId,
				fingerprint: `fp-${label}`,
				factLabel: "Price",
				category: "pricing",
				expected: "10",
				stated: "20",
				firstSeenAt: NOW,
				lastSeenAt: NOW,
			})
			.returning();
		await db.insert(accuracyErrorOccurrences).values({
			errorId: error.id,
			runId: run.id,
			brandId,
			model: "chatgpt",
			excerpt: "costs 20",
			seenAt: NOW,
		});
		await db.insert(competitors).values({ brandId, name: "Rival" });
		await db.insert(brandOpportunities).values({ brandId, report: {} });
		await db.insert(organizationSettings).values({ organizationId: orgId });
		await db.insert(usageEvents).values({ organizationId: orgId, brandId, eventType: "prompt_run" });
		const userId = `${label}-user-${tag}`;
		createdUsers.push(userId);
		await db.insert(user).values({ id: userId, name: label, email: `${userId}@example.com`, emailVerified: true });
		await db
			.insert(member)
			.values({ id: `${label}-m-${tag}`, organizationId: orgId, userId, role: "owner", createdAt: NOW });
		const [payment] = await db
			.insert(mobileMoneyPayments)
			.values({
				reference: `ref-${label}-${tag}`,
				organizationId: orgId,
				provider: "pawapay",
				mode: "live",
				plan: "starter",
				months: 1,
				amount: PAYMENT_XOF,
				currency: "XOF",
				country: "CI",
				status: "succeeded",
			})
			.returning();
		paymentIds.push(payment.id);
		await db.insert(prepaidPlans).values({ organizationId: orgId, plan: "starter", periodStart: NOW, periodEnd: NOW });
		await db.insert(subscription).values({
			id: `sub-row-${label}-${tag}`,
			plan: "pro",
			referenceId: orgId,
			stripeSubscriptionId: `sub_${label}_${tag}`,
			status: "active",
		});
		return { ...seeded, runId: run.id, paymentId: payment.id, userId };
	}

	let target: Awaited<ReturnType<typeof seedFullOrganization>>;
	let bystander: Awaited<ReturnType<typeof seedFullOrganization>>;

	beforeAll(async () => {
		target = await seedFullOrganization("erased");
		bystander = await seedFullOrganization("kept");
	});

	const owner = () => ({ userId: target.userId, email: `${target.userId}@example.com`, as: "owner" as const });

	it("refuses while a subscription is live and Stripe can't be reached, and changes nothing", async () => {
		await expect(eraseOrganization(target.orgId, owner(), { cancelStripeSubscription: null })).rejects.toBeInstanceOf(
			ErasureBlockedError,
		);
		expect(await db.select().from(brands).where(eq(brands.id, target.brandId))).toHaveLength(1);
	});

	it("refuses while a Mobile Money payment is still pending", async () => {
		const [pending] = await db
			.insert(mobileMoneyPayments)
			.values({
				reference: `pending-${tag}`,
				organizationId: target.orgId,
				provider: "pawapay",
				mode: "live",
				amount: PAYMENT_XOF,
				currency: "XOF",
				country: "CI",
			})
			.returning();
		paymentIds.push(pending.id);
		const cancel = vi.fn(async () => {});
		await expect(eraseOrganization(target.orgId, owner(), { cancelStripeSubscription: cancel })).rejects.toMatchObject({
			reason: "payment-pending",
		});
		expect(cancel).not.toHaveBeenCalled();
		await db.update(mobileMoneyPayments).set({ status: "expired" }).where(eq(mobileMoneyPayments.id, pending.id));
	});

	it("refuses too while a failed payment's page can still be paid, or a payment awaits review", async () => {
		const [retried] = await db
			.insert(mobileMoneyPayments)
			.values({
				reference: `retried-${tag}`,
				organizationId: target.orgId,
				provider: "pawapay",
				mode: "live",
				amount: PAYMENT_XOF,
				currency: "XOF",
				country: "CI",
				status: "failed",
				paymentUrl: "https://pay.example/retry",
				createdAt: new Date(NOW.getTime() - 3_600_000),
			})
			.returning();
		paymentIds.push(retried.id);
		const cancel = vi.fn(async () => {});
		const attempt = () => eraseOrganization(target.orgId, owner(), { cancelStripeSubscription: cancel });
		await expect(attempt()).rejects.toMatchObject({ reason: "payment-pending" });
		await db.update(mobileMoneyPayments).set({ status: "review" }).where(eq(mobileMoneyPayments.id, retried.id));
		await expect(attempt()).rejects.toMatchObject({ reason: "payment-pending" });
		expect(cancel).not.toHaveBeenCalled();
		await db
			.update(mobileMoneyPayments)
			.set({ status: "failed", createdAt: new Date(NOW.getTime() - 3 * DAY_MS) })
			.where(eq(mobileMoneyPayments.id, retried.id));
	});

	it("cancels the subscription, deletes every service record, keeps the payments and logs who did it", async () => {
		const cancel = vi.fn(async (_id: string) => {});
		const expire = vi.fn(async (_customer: string) => {});
		const unscheduled: string[] = [];
		await db
			.update(organization)
			.set({ stripeCustomerId: `cus_${tag}` })
			.where(eq(organization.id, target.orgId));
		const summary = await eraseOrganization(target.orgId, owner(), {
			cancelStripeSubscription: cancel,
			expireCheckoutSessions: expire,
			removePromptSchedules: async (ids) => {
				unscheduled.push(...ids);
			},
		});

		expect(cancel).toHaveBeenCalledWith(`sub_erased_${tag}`);
		// A Checkout session left open could still be paid for the erased organization.
		expect(expire).toHaveBeenCalledWith(`cus_${tag}`);
		expect(unscheduled).toEqual([target.promptId]);
		expect(summary).toMatchObject({ brands: 1, prompts: 1, runs: 1, keptPayments: KEPT_PAYMENTS });
		expect(await db.select().from(organization).where(eq(organization.id, target.orgId))).toEqual([]);
		expect(await db.select().from(brands).where(eq(brands.organizationId, target.orgId))).toEqual([]);
		expect(await db.select().from(prompts).where(eq(prompts.brandId, target.brandId))).toEqual([]);
		expect(await db.select().from(promptRuns).where(eq(promptRuns.brandId, target.brandId))).toEqual([]);
		expect(await db.select().from(citations).where(eq(citations.brandId, target.brandId))).toEqual([]);
		expect(
			await db.select().from(accuracyErrorOccurrences).where(eq(accuracyErrorOccurrences.runId, target.runId)),
		).toEqual([]);
		expect(await db.select().from(member).where(eq(member.organizationId, target.orgId))).toEqual([]);
		expect(await db.select().from(usageEvents).where(eq(usageEvents.organizationId, target.orgId))).toEqual([]);
		expect(await db.select().from(prepaidPlans).where(eq(prepaidPlans.organizationId, target.orgId))).toEqual([]);

		const [payment] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, target.paymentId));
		expect(payment).toMatchObject({ organizationId: null, amount: PAYMENT_XOF, status: "succeeded" });
		expect(await db.select({ id: user.id }).from(user).where(eq(user.id, target.userId))).toHaveLength(1);

		const [event] = await db
			.select()
			.from(securityEvents)
			.where(and(eq(securityEvents.organizationId, target.orgId), eq(securityEvents.action, "org.erased")));
		expect(event).toMatchObject({ actorUserId: target.userId, targetLabel: "Org erased", outcome: "success" });
		expect(event.details).toMatchObject({ as: "owner", brands: 1, keptPayments: KEPT_PAYMENTS });

		expect(await db.select().from(brands).where(eq(brands.id, bystander.brandId))).toHaveLength(1);
		expect(await db.select().from(promptRuns).where(eq(promptRuns.brandId, bystander.brandId))).toHaveLength(1);
	});
});
