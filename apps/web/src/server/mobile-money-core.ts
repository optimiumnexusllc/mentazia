/**
 * What the customer's mobile money pages read, without the request plumbing, so
 * integration tests can call it. Every view is scoped to one organization the
 * caller belongs to; phone numbers only ever appear masked.
 */

import { countryFromAcceptLanguage } from "@workspace/config/currency";
import {
	COUNTRY_NAMES,
	derivePrepaidStanding,
	MOBILE_MONEY_PROVIDER_LABELS,
	type MobileMoneyCurrency,
	type MobileMoneyProviderId,
	mobileMoneyCurrency,
	PROVIDER_COUNTRIES,
	type PrepaidStanding,
	prepaidGraceEndsAt,
	prepaidOffers,
} from "@workspace/config/mobile-money";
import { db } from "@workspace/lib/db/db";
import { mobileMoneyPayments } from "@workspace/lib/db/schema-mobile-money";
import { getOrgBillingState } from "@workspace/lib/entitlements";
import { coveredCountries, type PaymentRow, stripeRule } from "@workspace/lib/mobile-money";
import { and, desc, eq } from "drizzle-orm";

const RECENT_PAYMENTS = 10;

export interface CountryOption {
	code: string;
	name: { fr: string; en: string };
	currency: MobileMoneyCurrency;
	providers: { id: MobileMoneyProviderId; label: string; wallets: string[] }[];
}

export interface PaymentView {
	id: string;
	reference: string;
	status: string;
	plan: string | null;
	months: number | null;
	amount: number;
	currency: string;
	provider: string;
	providerLabel: string;
	paymentMethod: string | null;
	payerPhoneMasked: string | null;
	createdAt: string;
	activatedAt: string | null;
	periodEnd: string | null;
	organizationId: string | null;
}

export interface MobileMoneyOptions {
	countries: CountryOption[];
	suggestedCountry: string | null;
	offers: Record<MobileMoneyCurrency, ReturnType<typeof prepaidOffers>>;
	planKey: string | null;
	prepaid: PrepaidSummary | null;
	/** Why this organization cannot prepay now, if it cannot. */
	blocker: "stripe_active" | "custom_plan" | null;
	/** When a card subscription set to end hands over to the prepaid period. */
	startsAfter: string | null;
	payments: PaymentView[];
}

export function paymentView(row: PaymentRow): PaymentView {
	return {
		id: row.id,
		reference: row.reference,
		status: row.status,
		plan: row.plan,
		months: row.months,
		amount: row.amount,
		currency: row.currency,
		provider: row.provider,
		providerLabel: MOBILE_MONEY_PROVIDER_LABELS[row.provider as MobileMoneyProviderId] ?? row.provider,
		paymentMethod: row.paymentMethod,
		payerPhoneMasked: row.payerPhoneMasked,
		createdAt: row.createdAt.toISOString(),
		activatedAt: row.activatedAt?.toISOString() ?? null,
		periodEnd: row.periodEnd?.toISOString() ?? null,
		organizationId: row.organizationId,
	};
}

/** The countries this organization can pay from: live providers, and test ones that list it. */
export async function countryOptions(organizationId?: string | null): Promise<CountryOption[]> {
	const covered = await coveredCountries(organizationId);
	return Object.entries(covered)
		.flatMap(([code, providers]) => {
			const currency = mobileMoneyCurrency(code);
			if (!currency) return [];
			return [
				{
					code,
					name: COUNTRY_NAMES[code] ?? { fr: code, en: code },
					currency,
					providers: providers.map((id) => ({
						id,
						label: MOBILE_MONEY_PROVIDER_LABELS[id],
						wallets: [...(PROVIDER_COUNTRIES[id][code] ?? [])],
					})),
				},
			];
		})
		.sort((a, b) => a.name.fr.localeCompare(b.name.fr, "fr"));
}

export function suggestCountry(
	countries: CountryOption[],
	headers: { ipCountry?: string | null; acceptLanguage?: string | null },
): string | null {
	const codes = new Set(countries.map((country) => country.code));
	const guesses = [headers.ipCountry?.toUpperCase(), countryFromAcceptLanguage(headers.acceptLanguage)];
	return guesses.find((code): code is string => Boolean(code && codes.has(code))) ?? null;
}

function blockerFor(custom: boolean, stripeBlocks: boolean): MobileMoneyOptions["blocker"] {
	if (custom) return "custom_plan";
	return stripeBlocks ? "stripe_active" : null;
}

export async function mobileMoneyOptions(
	organizationId: string,
	headers: { ipCountry?: string | null; acceptLanguage?: string | null } = {},
	now = new Date(),
): Promise<MobileMoneyOptions> {
	const [countries, state, payments] = await Promise.all([
		countryOptions(organizationId),
		getOrgBillingState(organizationId, { mode: "cloud", now }),
		db
			.select()
			.from(mobileMoneyPayments)
			.where(
				and(eq(mobileMoneyPayments.organizationId, organizationId), eq(mobileMoneyPayments.purpose, "subscription")),
			)
			.orderBy(desc(mobileMoneyPayments.createdAt))
			.limit(RECENT_PAYMENTS),
	]);
	const rule = stripeRule(state.subscription);
	const prepaid = state.prepaid;
	return {
		countries,
		suggestedCountry: suggestCountry(countries, headers),
		offers: { XOF: prepaidOffers("XOF"), XAF: prepaidOffers("XAF") },
		planKey: state.entitlements.planKey,
		prepaid: prepaidSummary(prepaid, now),
		blocker: blockerFor(state.entitlements.planKey === "custom", rule.blocked),
		startsAfter: rule.notBefore?.toISOString() ?? null,
		payments: payments.map(paymentView),
	};
}

const RECHECK_MS = 10_000;
const HOUR_MS = 3_600_000;
const CHECK_HOURS = 48;
const RETRY_HOURS = 2;
/** A pending payment is asked about for as long as the worker would. */
const PENDING_POLL_MS = CHECK_HOURS * HOUR_MS;
/**
 * A failed attempt is asked about while the customer can still be on the
 * provider's page (Flutterwave keeps it an hour) and try again there.
 */
const FAILED_POLL_MS = RETRY_HOURS * HOUR_MS;

/** Whether the return page should ask the provider again now, rather than show what is stored. */
export function shouldAskProvider(
	payment: Pick<PaymentRow, "status" | "createdAt" | "lastCheckedAt">,
	now = Date.now(),
): boolean {
	const age = now - payment.createdAt.getTime();
	const open = payment.status === "pending" ? age < PENDING_POLL_MS : payment.status === "failed" && age < FAILED_POLL_MS;
	return open && (!payment.lastCheckedAt || now - payment.lastCheckedAt.getTime() >= RECHECK_MS);
}

export async function paymentForOrganization(paymentId: string): Promise<PaymentRow | null> {
	const [row] = await db.select().from(mobileMoneyPayments).where(eq(mobileMoneyPayments.id, paymentId));
	return row ?? null;
}

export interface PrepaidSummary {
	plan: string;
	periodEnd: string;
	graceEndsAt: string;
	standing: PrepaidStanding;
}

export function prepaidSummary(
	row: { plan: string; periodEnd: Date } | null | undefined,
	now = new Date(),
): PrepaidSummary | null {
	if (!row) return null;
	return {
		plan: row.plan,
		periodEnd: row.periodEnd.toISOString(),
		graceEndsAt: prepaidGraceEndsAt(row.periodEnd).toISOString(),
		standing: derivePrepaidStanding(row.periodEnd, now),
	};
}

/** Whether any provider takes payments: the billing page offers mobile money only then. */
export async function hasMobileMoney(): Promise<boolean> {
	return Object.keys(await coveredCountries()).length > 0;
}
