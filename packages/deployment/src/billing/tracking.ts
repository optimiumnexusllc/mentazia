/**
 * The follow-up side of billing: writes every webhook event into the journal, reads Stripe again when the journal
 * needs it (catch-up, a customer's invoices), and e-mails the operator about disputes, failed-payment bursts and
 * a silent webhook. None of it may fail the webhook.
 */

import { BRAND } from "@workspace/config/brand";
import { tl } from "@workspace/i18n";
import {
	type AlertConfig,
	alertConfig,
	alertsFor,
	type BillingAlert,
	claimEmailKey,
	confirmEmailKey,
	currentSignals,
	type PaymentConflict,
	releaseEmailKey,
	unsentAlerts,
} from "@workspace/lib/billing/alerts";
import { type BackfillClient, type BackfillResult, backfillFromStripe } from "@workspace/lib/billing/backfill";
import {
	type CatalogPriceRecord,
	catalogPriceRole,
	PRICE_KEY_METADATA,
	recordCatalogPrices,
} from "@workspace/lib/billing/catalog-prices";
import { type LivemodeFilter, type TrackDeps, type TrackResult, trackStripeEvent } from "@workspace/lib/billing/events";
import { type StripeEventLike, SUBSCRIPTION_COST_EXPAND } from "@workspace/lib/billing/extract";
import { formatMinor } from "@workspace/lib/billing/metrics";
import { operatorRecipients } from "@workspace/lib/proof/store";
import type Stripe from "stripe";
import { sendEmail as resendEmail } from "../email";
import { type EmailContent, escapeHtml } from "../email-templates";
import { getStripeClient } from "./stripe-client";
import { stripeKeyInfo } from "./stripe-key";

export type StripeMode = "test" | "live";

/** The mode of the server's key, null when it is missing or not an sk_/rk_ key; the key never leaves the server. */
export function stripeMode(key = process.env.STRIPE_SECRET_KEY): StripeMode | null {
	return stripeKeyInfo(key)?.mode ?? null;
}

/** Which journal rows the follow-up figures cover: those of the key's mode, never test and live together. */
export function currentLivemode(key = process.env.STRIPE_SECRET_KEY): LivemodeFilter {
	const mode = stripeMode(key);
	return mode === null ? null : mode === "live";
}

export function stripeTrackDeps(stripe: Stripe): TrackDeps {
	return {
		retrieveSubscription: (id) => stripe.subscriptions.retrieve(id, { expand: SUBSCRIPTION_COST_EXPAND }),
		chargeCustomer: async (chargeId) => {
			const charge = await stripe.charges.retrieve(chargeId);
			return typeof charge.customer === "string" ? charge.customer : (charge.customer?.id ?? null);
		},
	};
}

const ALERTING_TYPES: ReadonlySet<string> = new Set(["charge.dispute.created", "invoice.payment_failed"]);

export interface OnEventDeps {
	track?: (event: StripeEventLike) => Promise<TrackResult>;
	alert?: () => Promise<unknown>;
	log?: (message: string, error: unknown) => void;
	recordPrices?: (records: CatalogPriceRecord[]) => Promise<void>;
}

type ItemPrice = { id?: unknown; metadata?: Record<string, unknown> | null };

/** Catalog prices a subscription event names in metadata, so a price made outside the sync is known by id too. */
export function catalogPricesInEvent(event: StripeEventLike): CatalogPriceRecord[] {
	if (!event.type.startsWith("customer.subscription.")) return [];
	const items = (event.data.object as { items?: { data?: Array<{ price?: ItemPrice }> } }).items?.data ?? [];
	return items.flatMap((item): CatalogPriceRecord[] => {
		const id = item.price?.id;
		const key = item.price?.metadata?.[PRICE_KEY_METADATA];
		if (typeof id !== "string" || typeof key !== "string" || !catalogPriceRole(key)) return [];
		return [{ stripePriceId: id, priceKey: key, livemode: event.livemode }];
	});
}

const defaultLog = (message: string, error: unknown) =>
	console.error(message, error instanceof Error ? error.message : error);

async function runQuietly(task: () => Promise<unknown>, log: NonNullable<OnEventDeps["log"]>): Promise<void> {
	try {
		await task();
	} catch (error) {
		log("[billing] alert check failed:", error);
	}
}

/**
 * The `onEvent` hook of @better-auth/stripe: it runs after the module handled the event and a throw here would
 * answer Stripe with a 400, so every error is logged and swallowed.
 */
export async function onStripeEvent(event: StripeEventLike, deps: OnEventDeps = {}): Promise<void> {
	const log = deps.log ?? defaultLog;
	try {
		const track =
			deps.track ?? ((received) => trackStripeEvent(received, "webhook", stripeTrackDeps(getStripeClient())));
		const result = await track(event);
		const prices = catalogPricesInEvent(event);
		if (prices.length > 0) await (deps.recordPrices ?? recordCatalogPrices)(prices);
		if (result.inserted && ALERTING_TYPES.has(event.type)) {
			const alert = deps.alert ?? (() => checkBillingAlerts());
			// Not awaited: the operator's e-mail must not hold Stripe's request. Each alert key is claimed before its
			// e-mail goes out, so this and the hourly check never both send it.
			void runQuietly(alert, log);
		}
	} catch (error) {
		log(`[billing] could not journal Stripe event ${event.id}:`, error);
	}
}

function adminUrl(path: string): string {
	const base = process.env.APP_URL || BRAND.appUrl;
	return `${base.endsWith("/") ? base.slice(0, -1) : base}${path}`;
}

const SUIVI_PATH = "/admin/billing/suivi";

function dateLabel(iso: string | null): string {
	if (!iso) return tl("inconnue", "unknown");
	return new Date(iso).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });
}

const CONFLICT_LINES: Record<string, (subject: string) => string> = {
	organization_erased: (payment) =>
		tl(
			`Le paiement mobile money ${payment} a été confirmé après l’effacement de son organisation : aucune période n’a été accordée. Remboursez-le depuis le tableau de bord du prestataire.`,
			`Mobile money payment ${payment} was confirmed after its organization was erased: no period was granted. Refund it from the provider’s dashboard.`,
		),
	stripe_active: (payment) =>
		tl(
			`Le paiement mobile money ${payment} a été confirmé alors qu’un abonnement par carte qui se renouvelle couvre déjà la période : aucune période n’a été accordée. Remboursez-le depuis le tableau de bord du prestataire, ou résiliez la carte puis activez-le à la main dans la console mobile money.`,
			`Mobile money payment ${payment} was confirmed while a renewing card subscription already covers the period: no period was granted. Refund it from the provider’s dashboard, or cancel the card and then activate it by hand in the mobile money console.`,
		),
	"organization-erased": (stripe) =>
		tl(
			`Une session Stripe Checkout a été payée après l’effacement de son organisation : l’abonnement ${stripe} a été résilié aussitôt. Remboursez sa première facture dans le tableau de bord Stripe.`,
			`A Stripe Checkout session was paid after its organization was erased: subscription ${stripe} was cancelled at once. Refund its first invoice in the Stripe dashboard.`,
		),
	"card-checkout-over-prepaid": (stripe) =>
		tl(
			`Un abonnement par carte (${stripe}) a été souscrit alors qu’une période prépayée par mobile money court encore : le client paie deux fois les mêmes jours. Décidez quoi rembourser ou résilier.`,
			`A card subscription (${stripe}) was taken while a mobile money prepaid period still runs: the customer pays twice for the same days. Decide what to refund or cancel.`,
		),
	"card-cancellation-undone": (stripe) =>
		tl(
			`La résiliation de l’abonnement par carte ${stripe} a été annulée depuis le portail alors qu’une période prépayée par mobile money la suit : décidez quoi rembourser ou résilier.`,
			`The cancellation of card subscription ${stripe} was undone in the portal while a mobile money prepaid period follows it: decide what to refund or cancel.`,
		),
};

function conflictLines(conflict: PaymentConflict): { subject: string; lines: string[] } {
	const amount = conflict.amount !== null && conflict.currency ? ` (${conflict.amount} ${conflict.currency})` : "";
	const subject = `${conflict.reference ?? conflict.id}${amount}`;
	const line =
		CONFLICT_LINES[conflict.reason]?.(subject) ??
		tl(`Le paiement ${subject} attend une décision.`, `Payment ${subject} is waiting for a decision.`);
	return {
		subject: tl("Mentazia : paiement à examiner", "Mentazia: payment to review"),
		lines: [
			line,
			tl(
				`Organisation : ${conflict.organizationId ?? "effacée"}. Le ${dateLabel(conflict.at)} (UTC).`,
				`Organization: ${conflict.organizationId ?? "erased"}. On ${dateLabel(conflict.at)} (UTC).`,
			),
		],
	};
}

function alertLines(alert: BillingAlert): { subject: string; lines: string[] } {
	if (alert.kind === "payment-conflict") return conflictLines(alert.conflict);
	if (alert.kind === "dispute") {
		const { dispute } = alert;
		const amount =
			dispute.amount !== null && dispute.currency ? formatMinor(dispute.amount, dispute.currency, "fr") : "—";
		return {
			subject: tl(`Mentazia : litige Stripe ouvert (${amount})`, `Mentazia: Stripe dispute opened (${amount})`),
			lines: [
				tl(
					`Un client a contesté un paiement de ${amount}${dispute.organizationName ? ` (${dispute.organizationName})` : ""}.`,
					`A customer disputed a ${amount} payment${dispute.organizationName ? ` (${dispute.organizationName})` : ""}.`,
				),
				tl(`Motif : ${dispute.reason ?? "non précisé"}.`, `Reason: ${dispute.reason ?? "not given"}.`),
				tl(
					`Réponse attendue avant le ${dateLabel(dispute.dueBy)} (UTC), dans le tableau de bord Stripe.`,
					`Respond before ${dateLabel(dispute.dueBy)} (UTC), in the Stripe dashboard.`,
				),
			],
		};
	}
	if (alert.kind === "failed-burst") {
		return {
			subject: tl(
				`Mentazia : ${alert.failures} paiements échoués en ${alert.hours} h`,
				`Mentazia: ${alert.failures} failed payments in ${alert.hours} h`,
			),
			lines: [
				tl(
					`${alert.failures} paiements d’abonnement ont échoué ces ${alert.hours} dernières heures. Une panne côté banque, une carte expirée en série ou une erreur de configuration Stripe peut en être la cause.`,
					`${alert.failures} subscription payments failed in the last ${alert.hours} hours. A bank outage, a run of expired cards or a Stripe configuration error may be the cause.`,
				),
			],
		};
	}
	const quiet =
		alert.quietDays === null
			? tl(
					"Aucun événement Stripe n’est jamais arrivé par le webhook.",
					"No Stripe event has ever come through the webhook.",
				)
			: tl(
					`Dernier événement reçu par le webhook : ${dateLabel(alert.lastEventAt)} (il y a ${alert.quietDays} jour(s)).`,
					`Last event received through the webhook: ${dateLabel(alert.lastEventAt)} (${alert.quietDays} day(s) ago).`,
				);
	return {
		subject: tl("Mentazia : renouvellements Stripe non reçus", "Mentazia: Stripe renewals not received"),
		lines: [
			tl(
				`${alert.overdueRenewals} abonnement(s) sur ${alert.subscriptions} en cours auraient dû être renouvelés il y a plus d’un jour sans que l’application en soit informée. Le webhook est probablement cassé.`,
				`${alert.overdueRenewals} of ${alert.subscriptions} running subscription(s) should have renewed over a day ago without the app hearing about it. The webhook is probably broken.`,
			),
			quiet,
			tl(
				"Vérifiez son adresse et son secret sur la page Paiements › Configuration, puis renvoyez les événements manqués depuis Stripe (Workbench › Webhooks › Renvoyer) : seuls ces renvois mettent à jour le statut des abonnements. « Rattraper depuis Stripe » complète le journal des paiements mais ne change pas ces statuts.",
				"Check its URL and secret on the Payments › Setup page, then resend the missed events from Stripe (Workbench › Webhooks › Resend): only those deliveries update subscription statuses. “Catch Up from Stripe” fills in the payment log but does not change those statuses.",
			),
		],
	};
}

export function billingAlertEmail(alert: BillingAlert): EmailContent {
	const { subject, lines } = alertLines(alert);
	const url = adminUrl(SUIVI_PATH);
	const html = `
		<div style="font-family: sans-serif; max-width: 560px; margin: 0 auto;">
			<p style="font-size: 18px; font-weight: 700; color: #4338ca; margin: 0 0 16px;">Mentazia</p>
			<h1 style="font-size: 20px;">${escapeHtml(subject)}</h1>
			${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}
			<p><a href="${escapeHtml(url)}">${escapeHtml(tl("Ouvrir le suivi des paiements", "Open payment follow-up"))}</a></p>
			<p style="color: #9ca3af; font-size: 12px;">${escapeHtml(
				tl(
					"Vous recevez cet e-mail en tant qu’opérateur de cette instance. Chaque alerte n’est envoyée qu’une fois.",
					"You receive this e-mail as this instance’s operator. Each alert is sent once.",
				),
			)}</p>
		</div>`.trim();
	return { subject, html, text: [subject, "", ...lines, "", url].join("\n") };
}

export interface AlertRunDeps {
	sendEmail?: (to: string, content: EmailContent) => Promise<void>;
	recipients?: () => Promise<string[]>;
	config?: AlertConfig;
	now?: Date;
	/** Defaults to the mode of the server's key. */
	livemode?: LivemodeFilter;
}

/** Whether billing e-mails (alerts, dunning notices) can go out at all. */
export const billingEmailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);

/** Claims the alert's key, sends, then confirms; frees the claim if no recipient got it, so a later check retries. */
async function deliver(
	alert: BillingAlert,
	recipients: readonly string[],
	send: NonNullable<AlertRunDeps["sendEmail"]>,
	now: Date,
): Promise<number> {
	if (!(await claimEmailKey(alert.key, alert.kind, now))) return 0;
	const content = billingAlertEmail(alert);
	const results = await Promise.allSettled(recipients.map((to) => send(to, content)));
	const delivered = results.filter((result) => result.status === "fulfilled").length;
	await (delivered > 0 ? confirmEmailKey(alert.key, delivered) : releaseEmailKey(alert.key));
	results
		.filter((result): result is PromiseRejectedResult => result.status === "rejected")
		.forEach((result) => {
			defaultLog(`[billing] alert e-mail (${alert.kind}) failed:`, result.reason);
		});
	return delivered;
}

/** Sends each alert the current state calls for and that has not gone out yet; returns the alerts sent. */
export async function checkBillingAlerts(deps: AlertRunDeps = {}): Promise<BillingAlert[]> {
	const send = deps.sendEmail ?? (billingEmailConfigured() ? resendEmail : undefined);
	if (!send) {
		console.warn("[billing] alerts not checked: RESEND_API_KEY and RESEND_FROM_EMAIL are needed to e-mail them");
		return [];
	}
	const config = deps.config ?? alertConfig();
	const now = deps.now ?? new Date();
	const livemode = deps.livemode === undefined ? currentLivemode() : deps.livemode;
	const pending = await unsentAlerts(alertsFor(await currentSignals(config, now, livemode), config, now));
	if (pending.length === 0) return [];
	const recipients = await (deps.recipients ?? operatorRecipients)();
	if (recipients.length === 0) {
		console.warn(`[billing] ${pending.length} alert(s) pending but no operator recipient is set`);
		return [];
	}
	const delivered = await pending.reduce(
		async (sent, alert) => [...(await sent), ...((await deliver(alert, recipients, send, now)) > 0 ? [alert] : [])],
		Promise.resolve([] as BillingAlert[]),
	);
	return delivered;
}

export function stripeBackfillClient(stripe: Stripe): BackfillClient {
	return {
		...stripeTrackDeps(stripe),
		listEvents: async (params) => {
			const page = await stripe.events.list(params as Stripe.EventListParams);
			return { data: page.data, has_more: page.has_more };
		},
	};
}

/** The worker queue of "Catch up from Stripe": a run can read Stripe for minutes, too long for a request. */
export const BILLING_BACKFILL_QUEUE = "billing-backfill";

export interface BillingBackfillData {
	runId: string;
	requestedBy: string;
}

/** Runs a catch-up the console started (`runId`), in the worker. */
export function runStripeBackfill(requestedBy: string, runId?: string): Promise<BackfillResult> {
	return backfillFromStripe(stripeBackfillClient(getStripeClient()), requestedBy, new Date(), runId);
}

export interface InvoiceView {
	id: string;
	number: string | null;
	status: string | null;
	amountDue: number;
	amountPaid: number;
	currency: string;
	created: string;
	periodEnd: string | null;
	hostedInvoiceUrl: string | null;
}

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;
const INVOICE_CACHE_MINUTES = 5;
const INVOICE_CACHE_MS = INVOICE_CACHE_MINUTES * MS_PER_MINUTE;
const INVOICE_LIMIT = 24;
const invoiceCache = new Map<string, { at: number; invoices: InvoiceView[] }>();

function invoiceView(invoice: Stripe.Invoice): InvoiceView {
	return {
		id: invoice.id ?? "",
		number: invoice.number,
		status: invoice.status,
		amountDue: invoice.amount_due,
		amountPaid: invoice.amount_paid,
		currency: invoice.currency,
		created: new Date(invoice.created * MS_PER_SECOND).toISOString(),
		periodEnd: invoice.period_end ? new Date(invoice.period_end * MS_PER_SECOND).toISOString() : null,
		hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
	};
}

/** A customer's latest invoices, from Stripe, kept five minutes so reopening the page costs no API call. */
export async function customerInvoices(customerId: string, stripe: Stripe = getStripeClient()): Promise<InvoiceView[]> {
	const cached = invoiceCache.get(customerId);
	if (cached && Date.now() - cached.at < INVOICE_CACHE_MS) return cached.invoices;
	const page = await stripe.invoices.list({ customer: customerId, limit: INVOICE_LIMIT });
	const invoices = page.data.map(invoiceView);
	invoiceCache.set(customerId, { at: Date.now(), invoices });
	return invoices;
}
