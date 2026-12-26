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
	paymentMethodsSentence,
	prepaidGraceEndsAt,
	prepaidOffers,
} from "@workspace/config/mobile-money";
import { db } from "@workspace/lib/db/db";
import { mobileMoneyPayments } from "@workspace/lib/db/schema-mobile-money";
import { getOrgBillingState } from "@workspace/lib/entitlements";
import {
	coveredCountries,
	type PaymentRow,
	providerRow,
	stripeRule,
	type WalletView,
	walletsFor,
} from "@workspace/lib/mobile-money";
import { and, desc, eq } from "drizzle-orm";

export type { WalletView } from "@workspace/lib/mobile-money";
export { shouldAskProvider } from "./mobile-money-poll";

const RECENT_PAYMENTS = 10;

export interface CountryOption {
	code: string;
	name: { fr: string; en: string };
	currency: MobileMoneyCurrency;
	/** The one provider customers of this country pay through: pawaPay where it collects, else Flutterwave. */
	providers: { id: MobileMoneyProviderId; label: string; wallets: string[]; walletDetails: WalletView[] }[];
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
	/** Why this organization cannot prepay now, if it cannot; `card_unpaid` is a card refused at renewal. */
	blocker: "stripe_active" | "card_unpaid" | "custom_plan" | null;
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

/**
 * The countries this organization can pay from: live providers, and test ones
 * that list it. Where two providers collect, only the preferred one is offered.
 * pawaPay's wallets, limits and outages come from its account configuration.
 */
export async function countryOptions(organizationId?: string | null): Promise<CountryOption[]> {
	const [covered, pawaPay] = await Promise.all([coveredCountries(organizationId), providerRow("pawapay")]);
	return Object.entries(covered)
		.flatMap(([code, providers]) => {
			const currency = mobileMoneyCurrency(code);
			const id = providers[0];
			if (!currency || !id) return [];
			const walletDetails = id === "pawapay" && pawaPay ? walletsFor(pawaPay, code) : [];
			const wallets = walletDetails.length
				? walletDetails.map((wallet) => wallet.name)
				: [...(PROVIDER_COUNTRIES[id][code] ?? [])];
			return [
				{
					code,
					name: COUNTRY_NAMES[code] ?? { fr: code, en: code },
					currency,
					providers: [{ id, label: MOBILE_MONEY_PROVIDER_LABELS[id], wallets, walletDetails }],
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

function blockerFor(custom: boolean, stripeBlocks: boolean, cardStatus: string | null): MobileMoneyOptions["blocker"] {
	if (custom) return "custom_plan";
	if (!stripeBlocks) return null;
	return cardStatus === "past_due" ? "card_unpaid" : "stripe_active";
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
		blocker: blockerFor(state.entitlements.planKey === "custom", rule.blocked, state.subscription?.status ?? null),
		startsAfter: rule.notBefore?.toISOString() ?? null,
		payments: payments.map(paymentView),
	};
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

/** The site's sentence on how to pay, from the countries live providers really collect in. */
export async function publicPaymentMethods(): Promise<{ fr: string; en: string }> {
	return paymentMethodsSentence(await coveredCountries());
}
