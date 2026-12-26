/**
 * /mobile-money?org=… — pay a Mentazia plan in advance with mobile money. Outside
 * /app on purpose: an organization stopped by the paywall must still reach it.
 */

import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { MOBILE_MONEY_PROVIDER_LABELS, type MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { type PlanKey, planDisplayName } from "@workspace/config/plans";
import { tl } from "@workspace/i18n";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useState } from "react";
import { z } from "zod";
import { money } from "@/components/currency";
import { MobileMoneyCheckoutForm } from "@/components/mobile-money/checkout-form";
import { formatDay } from "@/components/mobile-money/format";
import { PaymentStatusBadge } from "@/components/mobile-money/payment-status";
import { pageHead } from "@/lib/route-head";
import { endUnpaidCardFn, getMobileMoneyOptionsFn, type MobileMoneyPage } from "@/server/mobile-money-fn";

export const Route = createFileRoute("/_authed/mobile-money/")({
	staticData: { crumb: "Mobile money", shell: "account" },
	// A bookmark or a shared link can lack the organization: the directory lets the reader pick one.
	validateSearch: z.object({ org: z.string().min(1).optional().catch(undefined) }),
	loaderDeps: ({ search }) => ({ org: search.org }),
	beforeLoad: ({ context }) => {
		if (!context.clientConfig?.features.billing) throw redirect({ to: "/app" });
	},
	loader: ({ deps }) => {
		if (!deps.org) throw redirect({ to: "/app" });
		return getMobileMoneyOptionsFn({ data: { organizationId: deps.org } });
	},
	head: pageHead({
		title: "Payer par mobile money",
		description: "Payez votre offre Mentazia d’avance par mobile money, en francs CFA.",
	}),
	component: MobileMoneyPageView,
});

function MobileMoneyPageView() {
	const page = Route.useLoaderData();
	return (
		<div className="mx-auto w-full max-w-5xl space-y-8 p-4 md:p-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold">{tl("Payer par mobile money", "Pay with Mobile Money")}</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						`Payez l’offre de ${page.organization.name} d’avance pour 1, 3, 6 ou 12 mois, en francs CFA, avec Orange Money, Wave, MTN MoMo ou Moov selon votre pays.`,
						`Pay for ${page.organization.name}’s plan in advance for 1, 3, 6 or 12 months, in CFA francs, with Orange Money, Wave, MTN MoMo or Moov depending on your country.`,
					)}
				</p>
			</div>
			<CurrentPlan page={page} />
			<Blockers page={page} />
			<Card>
				<CardHeader>
					<CardTitle>
						{page.prepaid
							? tl("Renouveler ou changer d’offre", "Renew or Change Plan")
							: tl("Choisir une offre", "Choose a Plan")}
					</CardTitle>
				</CardHeader>
				<CardContent>
					{page.countries.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							{tl(
								"Le paiement mobile money n’est pas encore ouvert. Écrivez-nous à contact@mentazia.com pour payer par mobile money ou par virement.",
								"Mobile money payment isn’t open yet. Write to contact@mentazia.com to pay by mobile money or bank transfer.",
							)}
						</p>
					) : (
						<MobileMoneyCheckoutForm page={page} />
					)}
				</CardContent>
			</Card>
			<PaymentHistory page={page} />
		</div>
	);
}

function CurrentPlan({ page }: { page: MobileMoneyPage }) {
	const prepaid = page.prepaid;
	const planName = page.planKey ? planDisplayName(page.planKey as PlanKey) : tl("Aucune", "None");
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4">
			<div className="space-y-1">
				<p className="text-sm text-muted-foreground">{tl("Offre actuelle", "Current plan")}</p>
				<p className="font-semibold">{planName}</p>
				{prepaid?.standing === "active" && (
					<p className="text-sm">
						{tl(`Payée jusqu’au ${formatDay(prepaid.periodEnd)}`, `Paid until ${formatDay(prepaid.periodEnd)}`)}
					</p>
				)}
			</div>
			<Link
				to="/app/org/$org/settings/billing"
				params={{ org: page.organization.slug }}
				className={buttonVariants({ variant: "outline", size: "sm" })}
			>
				{tl("Voir la facturation", "View Billing")}
			</Link>
		</div>
	);
}

/** A card refused at renewal: mobile money opens once it is ended, and the unpaid invoice is cancelled with it. */
function UnpaidCardAlert({ page }: { page: MobileMoneyPage }) {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const end = async () => {
		setBusy(true);
		setError(null);
		try {
			await endUnpaidCardFn({ data: { organizationId: page.organization.id } });
			await router.invalidate();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};
	return (
		<Alert>
			<AlertTitle>{tl("Abonnement par carte impayé", "Unpaid Card Subscription")}</AlertTitle>
			<AlertDescription className="space-y-3">
				<p>
					{tl(
						"Le dernier paiement par carte a échoué. Pour payer par mobile money à la place, arrêtez l’abonnement par carte : il prend fin tout de suite, sa facture impayée est annulée et votre carte ne sera plus débitée. La période payée par mobile money commencera dès le paiement.",
						"The last card payment failed. To pay with mobile money instead, end the card subscription: it stops at once, its unpaid invoice is cancelled and your card won’t be charged again. The mobile money period starts as soon as you pay.",
					)}
				</p>
				{page.isOrgAdmin && (
					<Button variant="outline" size="sm" disabled={busy} onClick={end}>
						{tl("Arrêter l’abonnement par carte", "End Card Subscription")}
					</Button>
				)}
				{error && <p className="text-sm text-destructive">{error}</p>}
			</AlertDescription>
		</Alert>
	);
}

function Blockers({ page }: { page: MobileMoneyPage }) {
	const prepaid = page.prepaid;
	return (
		<div className="space-y-3">
			{prepaid?.standing === "grace" && (
				<Alert variant="destructive">
					<AlertTitle>
						{tl("Période terminée, délai de grâce en cours", "Period Ended, Grace Period Running")}
					</AlertTitle>
					<AlertDescription>
						{tl(
							`Votre période payée s’est terminée le ${formatDay(prepaid.periodEnd)}. Le suivi continue jusqu’au ${formatDay(prepaid.graceEndsAt)} ; renouvelez avant pour que le suivi ne s’arrête pas.`,
							`Your paid period ended on ${formatDay(prepaid.periodEnd)}. Tracking goes on until ${formatDay(prepaid.graceEndsAt)}; renew before then to keep tracking on.`,
						)}
					</AlertDescription>
				</Alert>
			)}
			{page.blocker === "stripe_active" && (
				<Alert>
					<AlertTitle>{tl("Abonnement par carte en cours", "Card Subscription Running")}</AlertTitle>
					<AlertDescription>
						{tl(
							"Pour ne jamais payer deux fois la même période, résiliez d’abord l’abonnement par carte dans le portail de facturation. Une fois sa résiliation programmée, vous pourrez payer par mobile money : la période payée commencera à la fin de la période déjà réglée par carte.",
							"So you never pay twice for the same days, cancel the card subscription in the billing portal first. Once it is set to end, you can pay with mobile money: the prepaid period will start when the card period ends.",
						)}
					</AlertDescription>
				</Alert>
			)}
			{page.blocker === "card_unpaid" && <UnpaidCardAlert page={page} />}
			{page.blocker === "custom_plan" && (
				<Alert>
					<AlertDescription>
						{tl("Votre contrat sur mesure est facturé à part.", "Your custom agreement is billed separately.")}
					</AlertDescription>
				</Alert>
			)}
			{page.startsAfter && (
				<Alert>
					<AlertDescription>
						{tl(
							`Votre abonnement par carte se termine le ${formatDay(page.startsAfter)} : la période payée par mobile money commencera à cette date.`,
							`Your card subscription ends on ${formatDay(page.startsAfter)}: the mobile money period will start then.`,
						)}
					</AlertDescription>
				</Alert>
			)}
			{!page.isOrgAdmin && (
				<Alert>
					<AlertDescription>
						{tl("Seuls les administrateurs de l’organisation peuvent payer.", "Only organization admins can pay.")}
					</AlertDescription>
				</Alert>
			)}
			{page.isOrgAdmin && !page.emailVerified && (
				<Alert>
					<AlertDescription>
						{tl(
							"Vérifiez votre adresse e-mail pour pouvoir payer : le reçu y sera envoyé.",
							"Verify your email address to pay: the receipt is sent there.",
						)}
					</AlertDescription>
				</Alert>
			)}
		</div>
	);
}

function PaymentHistory({ page }: { page: MobileMoneyPage }) {
	if (page.payments.length === 0) return null;
	return (
		<section className="space-y-3">
			<h2 className="text-lg font-semibold">{tl("Paiements mobile money", "Mobile Money Payments")}</h2>
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>{tl("Date", "Date")}</TableHead>
						<TableHead>{tl("Offre", "Plan")}</TableHead>
						<TableHead className="text-right">{tl("Montant", "Amount")}</TableHead>
						<TableHead>{tl("Prestataire", "Provider")}</TableHead>
						<TableHead>{tl("Statut", "Status")}</TableHead>
						<TableHead>{tl("Référence", "Reference")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{page.payments.map((payment) => (
						<TableRow key={payment.id}>
							<TableCell>{formatDay(payment.createdAt)}</TableCell>
							<TableCell>
								{payment.plan ? planDisplayName(payment.plan as PlanKey) : "—"} · {payment.months}{" "}
								{tl("mois", payment.months === 1 ? "month" : "months")}
							</TableCell>
							<TableCell className="text-right tabular-nums">
								{money(payment.amount, payment.currency === "XAF" ? "xaf" : "xof")}
							</TableCell>
							<TableCell>
								{MOBILE_MONEY_PROVIDER_LABELS[payment.provider as MobileMoneyProviderId] ?? payment.provider}
							</TableCell>
							<TableCell>
								<PaymentStatusBadge status={payment.status} />
							</TableCell>
							<TableCell>
								<Link
									to="/mobile-money/$payment"
									params={{ payment: payment.id }}
									className="font-mono text-xs underline"
								>
									{payment.reference}
								</Link>
							</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</section>
	);
}
