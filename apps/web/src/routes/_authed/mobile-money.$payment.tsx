/**
 * /mobile-money/$payment — where the provider sends the customer back. The page
 * never takes the redirect's word: it asks the server, which asks the provider,
 * and shows the plan only once the payment is confirmed there.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type PlanKey, planDisplayName } from "@workspace/config/plans";
import { tl } from "@workspace/i18n";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { buttonVariants } from "@workspace/ui/components/button";
import { Spinner } from "@workspace/ui/components/spinner";
import { useEffect, useState } from "react";
import { money } from "@/components/currency";
import { formatDay } from "@/components/mobile-money/format";
import { forgetPaywall } from "@/lib/billing/queries";
import { pageHead } from "@/lib/route-head";
import { getMobileMoneyPaymentFn, type PaymentStatusView } from "@/server/mobile-money-fn";

const POLL_MS = 4_000;
/** A failed attempt can be followed by a paid one on the provider's page: the page keeps asking for a while. */
const POLLED_STATUSES = new Set(["pending", "failed"]);
/** Past this, the page stops asking; the worker keeps checking and the receipt arrives by e-mail. */
const GIVE_UP_MS = 600_000;

export const Route = createFileRoute("/_authed/mobile-money/$payment")({
	staticData: { crumb: "Paiement", shell: "account" },
	head: pageHead({ title: "Paiement mobile money", description: "Confirmation de votre paiement mobile money." }),
	component: PaymentReturnPage,
});

function PaymentReturnPage() {
	const { payment: paymentId } = Route.useParams();
	const queryClient = useQueryClient();
	const [startedAt] = useState(() => Date.now());
	// A render is not guaranteed once polling stops (identical answers change nothing), so a timer flips the state.
	const [timedOut, setTimedOut] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setTimedOut(true), GIVE_UP_MS);
		return () => clearTimeout(timer);
	}, []);
	const query = useQuery({
		queryKey: ["mobile-money-payment", paymentId],
		queryFn: () => getMobileMoneyPaymentFn({ data: { paymentId } }),
		refetchInterval: (current) =>
			POLLED_STATUSES.has(current.state.data?.status ?? "") && !timedOut && Date.now() - startedAt < GIVE_UP_MS
				? POLL_MS
				: false,
	});
	const payment = query.data;

	useEffect(() => {
		if (payment?.status === "succeeded") forgetPaywall(queryClient);
	}, [payment?.status, queryClient]);

	return (
		<div className="mx-auto w-full max-w-2xl space-y-6 p-4 md:p-8">
			<h1 className="text-3xl font-bold">{tl("Paiement mobile money", "Mobile Money Payment")}</h1>
			<div aria-live="polite" aria-busy={payment?.status === "pending"}>
				{query.isPending && <Waiting text={tl("Lecture du paiement…", "Loading the payment…")} />}
				{query.error && (
					<Alert variant="destructive">
						<AlertDescription>{tl("Paiement introuvable.", "Payment not found.")}</AlertDescription>
					</Alert>
				)}
				{payment && <PaymentOutcome payment={payment} timedOut={timedOut} />}
			</div>
		</div>
	);
}

function Waiting({ text }: { text: string }) {
	return (
		<div className="flex items-center gap-3 rounded-md border p-4">
			<Spinner className="size-5 text-muted-foreground" />
			<p>{text}</p>
		</div>
	);
}

function amountOf(payment: PaymentStatusView): string {
	return money(payment.amount, payment.currency === "XAF" ? "xaf" : "xof");
}

function retryLink(payment: PaymentStatusView) {
	if (!payment.organizationId) return null;
	return (
		<Link to="/mobile-money" search={{ org: payment.organizationId }} className={buttonVariants({ size: "sm" })}>
			{tl("Réessayer", "Try Again")}
		</Link>
	);
}

function PaymentOutcome({ payment, timedOut }: { payment: PaymentStatusView; timedOut: boolean }) {
	const plan = payment.plan ? planDisplayName(payment.plan as PlanKey) : tl("Paiement d’essai", "Test payment");
	if (payment.status === "succeeded") {
		return (
			<div className="space-y-4">
				<Alert>
					<AlertTitle>{tl("Paiement confirmé", "Payment Confirmed")}</AlertTitle>
					<AlertDescription>
						{payment.periodEnd
							? tl(
									`${payment.providerLabel} a confirmé ${amountOf(payment)}. L’offre ${plan} est active jusqu’au ${formatDay(payment.periodEnd)}. Le reçu vous est envoyé par e-mail.`,
									`${payment.providerLabel} confirmed ${amountOf(payment)}. The ${plan} plan is active until ${formatDay(payment.periodEnd)}. Your receipt is on its way by email.`,
								)
							: tl(
									`${payment.providerLabel} a confirmé ${amountOf(payment)}.`,
									`${payment.providerLabel} confirmed ${amountOf(payment)}.`,
								)}
					</AlertDescription>
				</Alert>
				{payment.organizationSlug && (
					<Link
						to="/app/org/$org"
						params={{ org: payment.organizationSlug }}
						className={buttonVariants({ size: "sm" })}
					>
						{tl("Aller à l’application", "Go to the App")}
					</Link>
				)}
			</div>
		);
	}
	if (payment.status === "pending") {
		return timedOut ? (
			<Alert>
				<AlertTitle>{tl("Confirmation en attente", "Confirmation Pending")}</AlertTitle>
				<AlertDescription>
					{tl(
						`${payment.providerLabel} ne nous a pas encore confirmé ce paiement. Si vous avez validé sur votre téléphone, l’offre s’activera dès la confirmation et vous recevrez le reçu par e-mail. Vous pouvez fermer cette page.`,
						`${payment.providerLabel} hasn’t confirmed this payment to us yet. If you approved it on your phone, the plan starts as soon as it is confirmed and the receipt comes by email. You can close this page.`,
					)}
				</AlertDescription>
			</Alert>
		) : (
			<Waiting
				text={tl(
					`En attente de la confirmation de ${payment.providerLabel} (${amountOf(payment)}). Validez le paiement sur votre téléphone si ce n’est pas déjà fait.`,
					`Waiting for ${payment.providerLabel} to confirm (${amountOf(payment)}). Approve the payment on your phone if you haven’t yet.`,
				)}
			/>
		);
	}
	if (payment.status.startsWith("refund")) {
		return (
			<Alert>
				<AlertTitle>{tl("Paiement remboursé", "Payment Refunded")}</AlertTitle>
				<AlertDescription>
					{tl(
						`Ce paiement (${amountOf(payment)}, référence ${payment.reference}) a été remboursé ou est en cours de remboursement vers votre portefeuille.`,
						`This payment (${amountOf(payment)}, reference ${payment.reference}) has been refunded, or is being refunded, to your wallet.`,
					)}
				</AlertDescription>
			</Alert>
		);
	}
	if (payment.status === "review") {
		return (
			<Alert variant="destructive">
				<AlertTitle>{tl("Paiement à vérifier", "Payment Under Review")}</AlertTitle>
				<AlertDescription>
					{tl(
						`Ce paiement ne peut pas être activé automatiquement. Notre équipe vérifie et vous recontacte ; référence ${payment.reference}.`,
						`This payment can’t be activated automatically. Our team is checking and will get back to you; reference ${payment.reference}.`,
					)}
				</AlertDescription>
			</Alert>
		);
	}
	return (
		<div className="space-y-4">
			<Alert variant="destructive">
				<AlertTitle>{tl("Le paiement n’a pas abouti", "The Payment Didn’t Go Through")}</AlertTitle>
				<AlertDescription>
					{tl(
						"Aucun montant n’a été validé pour ce paiement et votre offre n’a pas changé. Si vous réessayez sur la page du prestataire, cette page le verra ; sinon vous pouvez recommencer.",
						"No amount was approved for this payment and your plan hasn’t changed. If you try again on the provider’s page, this page will see it; otherwise you can start again.",
					)}
				</AlertDescription>
			</Alert>
			{retryLink(payment)}
		</div>
	);
}
