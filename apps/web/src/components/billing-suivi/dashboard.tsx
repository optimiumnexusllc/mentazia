import { IconAlertTriangle, IconExternalLink } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import type { BillingDashboard, DisputeView, UpcomingView } from "@workspace/lib/billing/dashboard";
import { stripeCustomerUrl } from "@workspace/lib/billing/metrics";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import type { ReactNode } from "react";
import { dateLabel, intervalLabel, money, percent, planLabel, statusLabel } from "./labels";

const DAY_MS = 86_400_000;
const URGENT_DAYS = 3;

function Tile({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
	return (
		<div className="rounded-lg border bg-card p-4">
			<p className="text-sm text-muted-foreground">{label}</p>
			<p className="mt-1 text-2xl font-semibold">{value}</p>
			{note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
		</div>
	);
}

function MoneyList({ amounts, empty }: { amounts: Record<string, number>; empty: string }) {
	const entries = Object.entries(amounts).filter(([, amount]) => amount !== 0);
	if (entries.length === 0) return <span>{empty}</span>;
	return (
		<span className="flex flex-col">
			{entries.map(([currency, amount]) => (
				<span key={currency}>{money(amount, currency)}</span>
			))}
		</span>
	);
}

function OrgLink({ id, name }: { id: string | null; name: string | null }) {
	if (!id) return <span className="text-muted-foreground">{tl("Non rattaché", "Not Linked")}</span>;
	return (
		<Link
			to="/admin/billing/suivi/$organizationId"
			params={{ organizationId: id }}
			className="font-medium underline-offset-2 hover:underline"
		>
			{name ?? id}
		</Link>
	);
}

export function EmailBanner() {
	return (
		<Alert variant="destructive">
			<IconAlertTriangle aria-hidden="true" />
			<AlertTitle>{tl("Les e-mails de paiement ne partent pas", "Payment E-mails Are Not Sent")}</AlertTitle>
			<AlertDescription>
				<p>
					{tl(
						"RESEND_API_KEY ou RESEND_FROM_EMAIL manque dans l’environnement du serveur : ni les alertes de cette page (litiges, rafales d’échecs, webhook muet), ni les e-mails d’impayé aux clients ne sont envoyés.",
						"RESEND_API_KEY or RESEND_FROM_EMAIL is missing from the server environment: neither this page’s alerts (disputes, failed-payment bursts, silent webhook) nor the unpaid-invoice e-mails to customers are sent.",
					)}
				</p>
			</AlertDescription>
		</Alert>
	);
}

export function HealthBanner({ data }: { data: BillingDashboard }) {
	const running = data.revenueSubscriptions;
	const quietDays = data.lastWebhookAt
		? Math.floor((Date.parse(data.generatedAt) - Date.parse(data.lastWebhookAt)) / DAY_MS)
		: null;
	const problems = [
		running > 0 && quietDays === null
			? tl(
					"Aucun événement n’est encore arrivé par le webhook Stripe alors que des abonnements sont en cours.",
					"No event has come through the Stripe webhook yet although subscriptions are running.",
				)
			: null,
		running > 0 && quietDays !== null && quietDays >= URGENT_DAYS
			? tl(`Aucun événement Stripe reçu depuis ${quietDays} jours.`, `No Stripe event received for ${quietDays} days.`)
			: null,
		data.overdueRenewals > 0
			? tl(
					`${data.overdueRenewals} abonnement(s) ont dépassé leur date de renouvellement sans que l’application en soit informée.`,
					`${data.overdueRenewals} subscription(s) passed their renewal date without the app hearing about it.`,
				)
			: null,
	].filter((problem): problem is string => problem !== null);
	if (problems.length === 0) return null;
	return (
		<Alert variant="destructive">
			<IconAlertTriangle aria-hidden="true" />
			<AlertTitle>{tl("Le webhook Stripe est peut-être cassé", "The Stripe Webhook May Be Broken")}</AlertTitle>
			<AlertDescription>
				{problems.map((problem) => (
					<p key={problem}>{problem}</p>
				))}
				<p>
					{tl(
						"Vérifiez l’adresse et le secret du webhook dans Paiements › Configuration, puis renvoyez les événements manqués depuis Stripe (Workbench › Webhooks) : seuls ces renvois mettent à jour le statut des abonnements. « Rattraper depuis Stripe » complète ce journal sans changer ces statuts.",
						"Check the webhook URL and secret in Payments › Setup, then resend the missed events from Stripe (Workbench › Webhooks): only those deliveries update subscription statuses. “Catch Up from Stripe” fills in this log without changing them.",
					)}
				</p>
			</AlertDescription>
		</Alert>
	);
}

export function KpiRow({ data }: { data: BillingDashboard }) {
	const none = tl("Aucun", "None");
	const eur = data.mrrEur;
	const eurNote =
		Object.keys(data.mrr).length > 1 && eur.missing.length < Object.keys(data.mrr).length
			? tl(
					`≈ ${money(eur.amount, "eur")} au total${eur.missing.length ? ` hors ${eur.missing.join(", ")} (pas de taux daté)` : ""} ; ${eur.rates.map((rate) => `${rate.pair} ${rate.rate} (${rate.day ?? tl("parité fixe", "fixed parity")})`).join(", ")}`,
					`≈ ${money(eur.amount, "eur")} in total${eur.missing.length ? ` excluding ${eur.missing.join(", ")} (no dated rate)` : ""}; ${eur.rates.map((rate) => `${rate.pair} ${rate.rate} (${rate.day ?? "fixed parity"})`).join(", ")}`,
				)
			: null;
	return (
		<section aria-labelledby="kpi-title" className="space-y-3">
			<h2 id="kpi-title" className="sr-only">
				{tl("Chiffres clés", "Key Figures")}
			</h2>
			<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<Tile
					label={tl("Revenu récurrent mensuel", "Monthly recurring revenue")}
					value={<MoneyList amounts={data.mrr} empty="—" />}
					note={
						<>
							{eurNote}
							{data.unpricedSubscriptions > 0
								? ` ${tl(
										`${data.unpricedSubscriptions} abonnement(s) sans tarif connu, non comptés : lancez le rattrapage.`,
										`${data.unpricedSubscriptions} subscription(s) with no known price, left out: run the catch-up.`,
									)}`
								: null}
						</>
					}
				/>
				<Tile
					label={tl("Abonnements payants", "Paying subscriptions")}
					value={data.revenueSubscriptions}
					note={tl("Actifs ou en retard de paiement", "Active or past due")}
				/>
				<Tile
					label={tl("Nouveaux ce mois-ci", "New this month")}
					value={data.movement.started}
					note={tl("Date de début chez Stripe", "Start date in Stripe")}
				/>
				<Tile
					label={tl("Résiliations ce mois-ci", "Cancellations this month")}
					value={data.movement.churned}
					note={tl(
						`Attrition ${percent(data.movement.churnRate)} sur ${data.movement.payingAtStart} payant(s) au 1er du mois`,
						`Churn ${percent(data.movement.churnRate)} of ${data.movement.payingAtStart} paying on the 1st`,
					)}
				/>
				<Tile
					label={tl("Paiements échoués ce mois-ci", "Failed payments this month")}
					value={data.failed.invoices}
					note={
						<>
							{tl(`${data.failed.attempts} tentative(s) ; `, `${data.failed.attempts} attempt(s); `)}
							<MoneyList amounts={data.failed.byCurrency} empty={none} />
						</>
					}
				/>
				<Tile
					label={tl("Relances en cours", "Dunning in progress")}
					value={data.dunning.length}
					note={tl("Abonnements en retard ou impayés", "Past-due or unpaid subscriptions")}
				/>
				<Tile
					label={tl("Remboursé ce mois-ci", "Refunded this month")}
					value={<MoneyList amounts={data.refunds} empty={none} />}
				/>
				<Tile
					label={tl("Litiges ouverts", "Open disputes")}
					value={data.disputes.length}
					note={
						data.disputes[0]?.dueBy
							? tl(
									`Prochaine échéance : ${dateLabel(data.disputes[0].dueBy, true)}`,
									`Next deadline: ${dateLabel(data.disputes[0].dueBy, true)}`,
								)
							: null
					}
				/>
			</div>
		</section>
	);
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>{title}</h2>
				</CardTitle>
				{description ? <CardDescription>{description}</CardDescription> : null}
			</CardHeader>
			<CardContent>{children}</CardContent>
		</Card>
	);
}

const Empty = ({ text }: { text: string }) => <p className="text-sm text-muted-foreground">{text}</p>;

export function PlansTable({ data }: { data: BillingDashboard }) {
	return (
		<Section
			title={tl("Abonnés par Offre", "Subscribers by Plan")}
			description={tl("Statut enregistré par le webhook Stripe.", "Status recorded by the Stripe webhook.")}
		>
			{data.plans.length === 0 ? (
				<Empty text={tl("Aucun abonnement en cours.", "No running subscription.")} />
			) : (
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Offre", "Plan")}</TableHead>
							<TableHead>{tl("Période", "Period")}</TableHead>
							<TableHead className="text-right">{tl("Actifs", "Active")}</TableHead>
							<TableHead className="text-right">{tl("En Essai", "Trialing")}</TableHead>
							<TableHead className="text-right">{tl("En Retard", "Past Due")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{data.plans.map((row) => (
							<TableRow key={`${row.plan}-${row.interval}`}>
								<TableCell>{planLabel(row.plan)}</TableCell>
								<TableCell>{intervalLabel(row.interval)}</TableCell>
								<TableCell className="text-right tabular-nums">{row.active}</TableCell>
								<TableCell className="text-right tabular-nums">{row.trialing}</TableCell>
								<TableCell className="text-right tabular-nums">{row.pastDue}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			)}
		</Section>
	);
}

function daysLeft(iso: string | null, now: string): number | null {
	if (!iso) return null;
	return Math.ceil((Date.parse(iso) - Date.parse(now)) / DAY_MS);
}

export function DisputesTable({ disputes, now }: { disputes: DisputeView[]; now: string }) {
	return (
		<Section
			title={tl("Litiges Ouverts", "Open Disputes")}
			description={tl(
				"Répondez dans le tableau de bord Stripe avant la date limite, sinon le litige est perdu.",
				"Respond in the Stripe dashboard before the deadline, or the dispute is lost.",
			)}
		>
			{disputes.length === 0 ? (
				<Empty text={tl("Aucun litige ouvert.", "No open dispute.")} />
			) : (
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Client", "Customer")}</TableHead>
							<TableHead>{tl("Montant", "Amount")}</TableHead>
							<TableHead>{tl("Motif", "Reason")}</TableHead>
							<TableHead>{tl("Statut", "Status")}</TableHead>
							<TableHead>{tl("Répondre Avant", "Respond By")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{disputes.map((dispute) => {
							const left = daysLeft(dispute.dueBy, now);
							return (
								<TableRow key={dispute.disputeId}>
									<TableCell>
										<OrgLink id={dispute.organizationId} name={dispute.organizationName} />
									</TableCell>
									<TableCell className="tabular-nums">{money(dispute.amount, dispute.currency)}</TableCell>
									<TableCell>{dispute.reason ?? "—"}</TableCell>
									<TableCell>{statusLabel(dispute.status)}</TableCell>
									<TableCell>
										{dateLabel(dispute.dueBy, true)}
										{left !== null && left <= URGENT_DAYS ? (
											<Badge variant="destructive" className="ml-2">
												{left <= 0 ? tl("Échue", "Overdue") : tl(`${left} j`, `${left} d`)}
											</Badge>
										) : null}
									</TableCell>
								</TableRow>
							);
						})}
					</TableBody>
				</Table>
			)}
		</Section>
	);
}

export function DunningTable({ data }: { data: BillingDashboard }) {
	return (
		<Section
			title={tl("Paiements Échoués et Relances", "Failed Payments and Dunning")}
			description={tl(
				"Stripe relance la carte selon vos réglages ; le client a déjà reçu l’e-mail de paiement échoué de Mentazia.",
				"Stripe retries the card per your settings; the customer already got Mentazia’s failed-payment e-mail.",
			)}
		>
			{data.dunning.length === 0 ? (
				<Empty text={tl("Aucune relance en cours.", "No dunning in progress.")} />
			) : (
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Client", "Customer")}</TableHead>
							<TableHead>{tl("Offre", "Plan")}</TableHead>
							<TableHead>{tl("Statut", "Status")}</TableHead>
							<TableHead>{tl("Montant Dû", "Amount Due")}</TableHead>
							<TableHead className="text-right">{tl("Tentatives", "Attempts")}</TableHead>
							<TableHead>{tl("Prochain Essai", "Next Retry")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{data.dunning.map((row) => (
							<TableRow key={row.organizationId}>
								<TableCell>
									<OrgLink id={row.organizationId} name={row.organizationName} />
								</TableCell>
								<TableCell>{planLabel(row.plan)}</TableCell>
								<TableCell>{statusLabel(row.status)}</TableCell>
								<TableCell className="tabular-nums">{money(row.amount, row.currency)}</TableCell>
								<TableCell className="text-right tabular-nums">{row.attemptCount ?? "—"}</TableCell>
								<TableCell>
									{row.nextPaymentAttempt
										? dateLabel(row.nextPaymentAttempt, true)
										: tl("Aucun prévu", "None scheduled")}
								</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			)}
		</Section>
	);
}

export function UpcomingTable({
	title,
	description,
	rows,
	empty,
	dateHeader,
}: {
	title: string;
	description: string;
	rows: UpcomingView[];
	empty: string;
	dateHeader: string;
}) {
	return (
		<Section title={title} description={description}>
			{rows.length === 0 ? (
				<Empty text={empty} />
			) : (
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Client", "Customer")}</TableHead>
							<TableHead>{tl("Offre", "Plan")}</TableHead>
							<TableHead>{dateHeader}</TableHead>
							<TableHead className="text-right">{tl("Montant Prévu", "Expected Amount")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{rows.map((row) => (
							<TableRow key={`${row.organizationId}-${row.at}`}>
								<TableCell>
									<OrgLink id={row.organizationId} name={row.organizationName} />
								</TableCell>
								<TableCell>
									{planLabel(row.plan)} · {intervalLabel(row.interval)}
								</TableCell>
								<TableCell>{dateLabel(row.at)}</TableCell>
								<TableCell className="text-right tabular-nums">{money(row.amount, row.currency)}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			)}
		</Section>
	);
}

export function StripeCustomerLink({ customerId, livemode }: { customerId: string; livemode: boolean }) {
	return (
		<a
			href={stripeCustomerUrl(customerId, livemode)}
			target="_blank"
			rel="noreferrer noopener"
			className="inline-flex items-center gap-1 text-sm font-medium underline-offset-2 hover:underline"
		>
			{livemode
				? tl("Ouvrir dans Stripe (production)", "Open in Stripe (Live)")
				: tl("Ouvrir dans Stripe (mode test)", "Open in Stripe (Test Mode)")}
			<IconExternalLink className="size-4" aria-hidden="true" />
			<span className="sr-only">{tl("(nouvel onglet)", "(new tab)")}</span>
		</a>
	);
}
