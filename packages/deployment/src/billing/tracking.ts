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
	currentSignals,
	markAlertSent,
	unsentAlerts,
} from "@workspace/lib/billing/alerts";
import { type BackfillClient, type BackfillResult, backfillFromStripe } from "@workspace/lib/billing/backfill";
import { type TrackDeps, type TrackResult, trackStripeEvent } from "@workspace/lib/billing/events";
import type { StripeEventLike } from "@workspace/lib/billing/extract";
import { formatMinor } from "@workspace/lib/billing/metrics";
import { operatorRecipients } from "@workspace/lib/proof/store";
import type Stripe from "stripe";
import { sendEmail as resendEmail } from "../email";
import { type EmailContent, escapeHtml } from "../email-templates";
import { getStripeClient } from "./stripe-client";

export type StripeMode = "test" | "live";

/** The mode of the server's key, from its prefix only; the key itself never leaves the server. */
export function stripeMode(key = process.env.STRIPE_SECRET_KEY): StripeMode | null {
	if (!key) return null;
	return key.startsWith("sk_live_") || key.startsWith("rk_live_") ? "live" : "test";
}

export function stripeTrackDeps(stripe: Stripe): TrackDeps {
	return {
		retrieveSubscription: (id) => stripe.subscriptions.retrieve(id, { expand: ["discounts"] }),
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
		if (result.inserted && ALERTING_TYPES.has(event.type)) {
			const alert = deps.alert ?? (() => checkBillingAlerts());
			// Not awaited: the operator's e-mail must not hold Stripe's request; the hourly check catches a miss.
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

function alertLines(alert: BillingAlert): { subject: string; lines: string[] } {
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
	return {
		subject: tl("Mentazia : aucun événement Stripe reçu", "Mentazia: no Stripe event received"),
		lines: [
			tl(
				`Aucun événement Stripe n’est arrivé par le webhook depuis ${alert.days} jours (dernier : ${dateLabel(alert.lastEventAt)}), alors que ${alert.subscriptions} abonnement(s) sont en cours. Le webhook est probablement cassé : vérifiez son adresse et son secret dans Stripe, puis lancez « Rattraper depuis Stripe ».`,
				`No Stripe event has come through the webhook for ${alert.days} days (last: ${dateLabel(alert.lastEventAt)}) while ${alert.subscriptions} subscription(s) are running. The webhook is probably broken: check its URL and secret in Stripe, then run “Catch Up from Stripe”.`,
			),
			...(alert.overdueRenewals > 0
				? [
						tl(
							`${alert.overdueRenewals} abonnement(s) auraient dû être renouvelés sans que l’application en soit informée.`,
							`${alert.overdueRenewals} subscription(s) should have renewed without the app hearing about it.`,
						),
					]
				: []),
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
}

const canEmail = () => Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);

async function deliver(
	alert: BillingAlert,
	recipients: readonly string[],
	send: NonNullable<AlertRunDeps["sendEmail"]>,
): Promise<number> {
	const content = billingAlertEmail(alert);
	const results = await Promise.allSettled(recipients.map((to) => send(to, content)));
	const delivered = results.filter((result) => result.status === "fulfilled").length;
	if (delivered > 0) await markAlertSent(alert, delivered);
	results
		.filter((result): result is PromiseRejectedResult => result.status === "rejected")
		.forEach((result) => {
			defaultLog(`[billing] alert e-mail (${alert.kind}) failed:`, result.reason);
		});
	return delivered;
}

/** Sends each alert the current state calls for and that has not gone out yet; returns the alerts sent. */
export async function checkBillingAlerts(deps: AlertRunDeps = {}): Promise<BillingAlert[]> {
	const send = deps.sendEmail ?? (canEmail() ? resendEmail : undefined);
	if (!send) return [];
	const config = deps.config ?? alertConfig();
	const now = deps.now ?? new Date();
	const pending = await unsentAlerts(alertsFor(await currentSignals(config, now), config, now));
	if (pending.length === 0) return [];
	const recipients = await (deps.recipients ?? operatorRecipients)();
	if (recipients.length === 0) return [];
	const delivered = await pending.reduce(
		async (sent, alert) => [...(await sent), ...((await deliver(alert, recipients, send)) > 0 ? [alert] : [])],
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

export function runStripeBackfill(requestedBy: string): Promise<BackfillResult> {
	return backfillFromStripe(stripeBackfillClient(getStripeClient()), requestedBy);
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
