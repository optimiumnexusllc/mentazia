import { useQuery } from "@tanstack/react-query";
import { MOBILE_MONEY_PROVIDER_LABELS, type MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { getLocale, tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Spinner } from "@workspace/ui/components/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { Textarea } from "@workspace/ui/components/textarea";
import { Fragment, useId, useState } from "react";
import { money } from "@/components/currency";
import { PaymentStatusBadge } from "@/components/mobile-money/payment-status";
import {
	activateMobileMoneyPaymentFn,
	checkMobileMoneyPaymentFn,
	getMobileMoneyPaymentJournalFn,
	type MobileMoneyAdminView,
	recordMobileMoneyRefundFn,
	refundMobileMoneyPaymentFn,
	resendMobileMoneyNotificationFn,
} from "@/server/mobile-money-admin-fn";
import { ConfirmDialog } from "./confirm-dialog";

type Payment = MobileMoneyAdminView["payments"][number];
type Action = { kind: "activate" | "refund" | "record"; payment: Payment } | null;

function dateTime(iso: string | null): string {
	if (!iso) return "—";
	return new Date(iso).toLocaleString(getLocale() === "en" ? "en-GB" : "fr-FR", {
		dateStyle: "short",
		timeStyle: "short",
	});
}

function providerLabel(provider: string): string {
	return MOBILE_MONEY_PROVIDER_LABELS[provider as MobileMoneyProviderId] ?? provider;
}

const ACTIVATABLE = new Set(["pending", "failed", "expired", "review"]);
/** refund_unknown: the last request went unanswered; a new attempt first asks the provider what it has. */
const REFUNDABLE_BY_API = new Set(["succeeded", "refund_unknown", "refund_failed"]);

function refundAction(payment: Payment): "refund" | "record" | null {
	if (payment.purpose !== "subscription") return null;
	if (payment.refundApi) return REFUNDABLE_BY_API.has(payment.status) ? "refund" : null;
	return payment.status === "succeeded" ? "record" : null;
}

export function PaymentsTable({ payments, onChange }: { payments: Payment[]; onChange: () => void }) {
	const [action, setAction] = useState<Action>(null);
	const [open, setOpen] = useState<string | null>(null);
	const [checking, setChecking] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const check = async (payment: Payment) => {
		setChecking(payment.id);
		setNotice(null);
		try {
			const result = await checkMobileMoneyPaymentFn({ data: { paymentId: payment.id } });
			setNotice(`${payment.reference} : ${result.state}${result.message ? ` (${result.message})` : ""}`);
			onChange();
		} catch (cause) {
			setNotice(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setChecking(null);
		}
	};

	if (payments.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl("Aucun paiement pour ces filtres.", "No payments for these filters.")}
			</p>
		);
	}

	return (
		<div className="space-y-3">
			{notice && (
				<p role="status" className="text-sm">
					{notice}
				</p>
			)}
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>{tl("Date", "Date")}</TableHead>
						<TableHead>{tl("Statut", "Status")}</TableHead>
						<TableHead className="text-right">{tl("Montant", "Amount")}</TableHead>
						<TableHead>{tl("Organisation", "Organization")}</TableHead>
						<TableHead>{tl("Offre", "Plan")}</TableHead>
						<TableHead>{tl("Prestataire", "Provider")}</TableHead>
						<TableHead>{tl("Référence", "Reference")}</TableHead>
						<TableHead>{tl("Actions", "Actions")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{payments.map((payment) => (
						<Fragment key={payment.id}>
							<TableRow>
								<TableCell className="whitespace-nowrap">{dateTime(payment.createdAt)}</TableCell>
								<TableCell>
									<PaymentStatusBadge status={payment.status} />
									{payment.failureReason && (
										<span className="block text-xs text-muted-foreground">{payment.failureReason}</span>
									)}
								</TableCell>
								<TableCell className="text-right tabular-nums">
									{money(payment.amount, payment.currency === "XAF" ? "xaf" : "xof")}
								</TableCell>
								<TableCell>
									{payment.purpose === "test" ? tl("Essai (admin)", "Test (admin)") : (payment.organizationName ?? "—")}
								</TableCell>
								<TableCell>{payment.plan ? `${payment.plan} · ${payment.months}` : "—"}</TableCell>
								<TableCell>
									{providerLabel(payment.provider)}{" "}
									<span className="text-xs text-muted-foreground">{payment.mode}</span>
								</TableCell>
								<TableCell className="font-mono text-xs">{payment.reference}</TableCell>
								<TableCell>
									<div className="flex flex-wrap gap-1">
										<Button
											size="sm"
											variant="outline"
											disabled={checking !== null}
											onClick={() => void check(payment)}
										>
											{checking === payment.id ? <Spinner /> : null}
											{tl("Vérifier", "Check")}
										</Button>
										<Button
											size="sm"
											variant="ghost"
											aria-expanded={open === payment.id}
											onClick={() => setOpen(open === payment.id ? null : payment.id)}
										>
											{tl("Journal", "Log")}
										</Button>
										{ACTIVATABLE.has(payment.status) && payment.purpose === "subscription" && (
											<Button size="sm" variant="ghost" onClick={() => setAction({ kind: "activate", payment })}>
												{tl("Activer manuellement", "Activate Manually")}
											</Button>
										)}
										{refundAction(payment) && (
											<Button
												size="sm"
												variant="ghost"
												onClick={() => setAction({ kind: refundAction(payment) ?? "record", payment })}
											>
												{refundAction(payment) === "refund"
													? tl("Rembourser", "Refund")
													: tl("Enregistrer un remboursement", "Record a Refund")}
											</Button>
										)}
									</div>
								</TableCell>
							</TableRow>
							{open === payment.id && (
								<TableRow>
									<TableCell colSpan={8}>
										<PaymentDetail payment={payment} />
									</TableCell>
								</TableRow>
							)}
						</Fragment>
					))}
				</TableBody>
			</Table>
			<ActionDialogs action={action} onClose={() => setAction(null)} onDone={onChange} />
		</div>
	);
}

/** Asks pawaPay to send this payment's callback again: checks the webhook address and signature end to end. */
function ResendNotification({ paymentId }: { paymentId: string }) {
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<string | null>(null);
	const resend = async () => {
		setBusy(true);
		try {
			const outcome = await resendMobileMoneyNotificationFn({ data: { paymentId } });
			setResult(
				outcome.ok
					? tl(
							"Callback renvoyé : suivez webhook_received dans le journal.",
							"Callback resent: watch for webhook_received in the log.",
						)
					: tl(`Refusé par pawaPay : ${outcome.message}`, `Refused by pawaPay: ${outcome.message}`),
			);
		} catch (cause) {
			setResult(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="flex flex-wrap items-center gap-2">
			<Button size="sm" variant="outline" disabled={busy} onClick={() => void resend()}>
				{busy ? <Spinner /> : null}
				{tl("Renvoyer le callback", "Resend Callback")}
			</Button>
			{result && (
				<span role="status" className="text-xs">
					{result}
				</span>
			)}
		</div>
	);
}

function PaymentDetail({ payment }: { payment: Payment }) {
	const { data: entries, isPending: loading } = useQuery({
		queryKey: ["admin", "mobile-money", "journal", payment.id],
		queryFn: () => getMobileMoneyPaymentJournalFn({ data: { paymentId: payment.id } }),
	});
	return (
		<div className="space-y-2 text-sm">
			<p className="text-muted-foreground">
				{[
					payment.paymentMethod && `${tl("Moyen", "Method")} : ${payment.paymentMethod}`,
					payment.payerPhoneMasked && `${tl("Numéro", "Number")} : ${payment.payerPhoneMasked}`,
					payment.providerTransactionId &&
						`${tl("Transaction prestataire", "Provider transaction")} : ${payment.providerTransactionId}`,
					payment.periodEnd && `${tl("Période jusqu’au", "Period until")} ${dateTime(payment.periodEnd)}`,
					payment.refundReference && `${tl("Remboursement", "Refund")} : ${payment.refundReference}`,
					payment.revokedAt && `${tl("Période reprise le", "Period taken back on")} ${dateTime(payment.revokedAt)}`,
					payment.revokeRestoredAt &&
						`${tl("Période rendue (remboursement échoué) le", "Period given back (refund failed) on")} ${dateTime(payment.revokeRestoredAt)}`,
				]
					.filter(Boolean)
					.join(" · ") || "—"}
			</p>
			{payment.canResend && <ResendNotification paymentId={payment.id} />}
			{loading && <Spinner />}
			<ul className="space-y-1">
				{(entries ?? []).map((entry) => (
					<li key={`${entry.at}-${entry.kind}`} className="font-mono text-xs">
						{dateTime(entry.at)} · {entry.kind} · {entry.actor} · {entry.detail}
					</li>
				))}
			</ul>
		</div>
	);
}

function ActionDialogs({ action, onClose, onDone }: { action: Action; onClose: () => void; onDone: () => void }) {
	const id = useId();
	const [reason, setReason] = useState("");
	const [refundReference, setRefundReference] = useState("");
	const [revoke, setRevoke] = useState(true);
	const [revokeUntil, setRevokeUntil] = useState("");
	const payment = action?.payment;
	if (!payment) return null;
	const live = payment.mode === "live";
	const until = revoke && revokeUntil ? revokeUntil : null;
	const revokeBox = (
		<div className="space-y-2">
			<label className="flex items-center gap-2 text-sm">
				<input type="checkbox" checked={revoke} onChange={(event) => setRevoke(event.target.checked)} />
				{tl(
					"Retirer ce que ce paiement a accordé (sa valeur, convertie à l’offre en cours)",
					"Take back what this payment granted (its value, converted to the current plan)",
				)}
			</label>
			{revoke && (
				<div className="space-y-1">
					<Label htmlFor={`${id}-until`}>{tl("Ou fin de période à appliquer", "Or Period End to Apply")}</Label>
					<Input
						id={`${id}-until`}
						type="date"
						className="w-44"
						value={revokeUntil}
						onChange={(event) => setRevokeUntil(event.target.value)}
					/>
					<p className="text-xs text-muted-foreground">
						{tl(
							"Facultatif ; obligatoire pour un ancien paiement quand l’offre a changé depuis. Jamais plus tard que la fin actuelle ni avant aujourd’hui.",
							"Optional; required for an older payment when the plan has changed since. Never later than the current end nor before today.",
						)}
					</p>
				</div>
			)}
		</div>
	);

	return (
		<>
			<ConfirmDialog
				open={action.kind === "activate"}
				title={tl("Activer manuellement", "Activate Manually")}
				description={tl(
					"À n’utiliser que si l’argent est bien arrivé (tableau de bord du prestataire, relevé) alors que l’API ne le confirme pas. La raison est gardée au journal.",
					"Only when the money did arrive (provider dashboard, statement) but the API doesn’t confirm it. The reason is kept in the log.",
				)}
				subject={payment.reference}
				live={live}
				actionLabel={tl("Activer", "Activate")}
				onConfirm={async (confirmText) => {
					await activateMobileMoneyPaymentFn({ data: { paymentId: payment.id, reason, confirmText } });
					onDone();
				}}
				onClose={onClose}
			>
				<div className="space-y-1">
					<Label htmlFor={`${id}-reason`}>
						{tl("Preuve et raison (10 caractères au moins)", "Proof and Reason (10 characters or more)")}
					</Label>
					<Textarea id={`${id}-reason`} value={reason} onChange={(event) => setReason(event.target.value)} />
				</div>
			</ConfirmDialog>
			<ConfirmDialog
				open={action.kind === "refund"}
				title={tl("Rembourser par l’API", "Refund Through the API")}
				description={tl(
					`Rembourse ${payment.amount} ${payment.currency} sur le portefeuille du client par l’API ${providerLabel(payment.provider)}. Les remboursements mobile money prennent quelques jours. Si une demande précédente est restée sans réponse, Mentazia demande d’abord au prestataire si elle a abouti.`,
					`Refunds ${payment.amount} ${payment.currency} to the customer’s wallet through the ${providerLabel(payment.provider)} API. Mobile money refunds take a few days. If an earlier request went unanswered, Mentazia first asks the provider whether it went through.`,
				)}
				subject={payment.reference}
				live={live}
				destructive
				actionLabel={tl("Rembourser", "Refund")}
				onConfirm={async (confirmText) => {
					await refundMobileMoneyPaymentFn({
						data: { paymentId: payment.id, revoke, revokeUntil: until, confirmText },
					});
					onDone();
				}}
				onClose={onClose}
			>
				{revokeBox}
			</ConfirmDialog>
			<ConfirmDialog
				open={action.kind === "record"}
				title={tl("Enregistrer un remboursement", "Record a Refund")}
				description={tl(
					`${providerLabel(payment.provider)} n’a pas d’API de remboursement : remboursez depuis son tableau de bord (ou via son support, avec la référence ${payment.reference} et l’identifiant opérateur), puis notez ici la référence du remboursement.`,
					`${providerLabel(payment.provider)} has no refund API: refund from its dashboard (or through its support, with reference ${payment.reference} and the operator ID), then note the refund reference here.`,
				)}
				subject={payment.reference}
				live={live}
				actionLabel={tl("Enregistrer", "Record")}
				onConfirm={async (confirmText) => {
					await recordMobileMoneyRefundFn({
						data: { paymentId: payment.id, reference: refundReference, revoke, revokeUntil: until, confirmText },
					});
					onDone();
				}}
				onClose={onClose}
			>
				<div className="space-y-1">
					<Label htmlFor={`${id}-refund`}>{tl("Référence du remboursement", "Refund Reference")}</Label>
					<Input
						id={`${id}-refund`}
						value={refundReference}
						onChange={(event) => setRefundReference(event.target.value)}
					/>
				</div>
				{revokeBox}
			</ConfirmDialog>
		</>
	);
}
