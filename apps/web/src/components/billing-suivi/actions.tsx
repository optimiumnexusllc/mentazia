import { useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import type { BillingDashboard } from "@workspace/lib/billing/dashboard";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { useId, useState } from "react";
import type { BackfillOutcome } from "@/server/billing-suivi";
import { exportBillingCsvFn, runBillingBackfillFn } from "@/server/billing-suivi-fn";
import { dateLabel, downloadCsv } from "./labels";

type Message = { ok: boolean; text: string } | null;

function StatusLine({ message }: { message: Message }) {
	return (
		<p role="status" aria-live="polite" className={`text-sm ${message?.ok === false ? "text-destructive" : ""}`}>
			{message?.text ?? ""}
		</p>
	);
}

function backfillMessage(outcome: BackfillOutcome): Message {
	if (!outcome.ok) {
		return {
			ok: false,
			text:
				outcome.reason === "running"
					? tl("Un rattrapage est déjà en cours.", "A catch-up is already running.")
					: tl("Aucune clé Stripe n’est configurée sur le serveur.", "No Stripe key is set on the server."),
		};
	}
	return {
		ok: true,
		text: tl(
			"Rattrapage lancé en arrière-plan : son résultat s’affiche ici dès qu’il est terminé.",
			"Catch-up started in the background: its result shows here as soon as it is done.",
		),
	};
}

type LastBackfill = BillingDashboard["lastBackfill"];

function lastBackfillText(run: NonNullable<LastBackfill>): string {
	if (!run.finished) {
		return tl(
			`Rattrapage en cours depuis ${dateLabel(run.at, true)}…`,
			`Catch-up running since ${dateLabel(run.at, true)}…`,
		);
	}
	if (run.error) {
		return tl(
			`Dernier rattrapage (${dateLabel(run.at, true)}) en échec : ${run.error}.`,
			`Last catch-up (${dateLabel(run.at, true)}) failed: ${run.error}.`,
		);
	}
	return tl(
		`Dernier rattrapage : ${dateLabel(run.at, true)}, ${run.read} événement(s) lus, ${run.inserted} ajouté(s), ${run.subscriptionsSynced} tarif(s) relus.`,
		`Last catch-up: ${dateLabel(run.at, true)}, ${run.read} event(s) read, ${run.inserted} added, ${run.subscriptionsSynced} price(s) read again.`,
	);
}

export function BackfillButton({ mode, lastBackfill }: { mode: "test" | "live" | null; lastBackfill: LastBackfill }) {
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<Message>(null);

	const running = lastBackfill !== null && !lastBackfill.finished;
	const run = async () => {
		setBusy(true);
		setMessage(null);
		try {
			const outcome = await runBillingBackfillFn({ data: { confirm: true } });
			setMessage(backfillMessage(outcome));
			await queryClient.invalidateQueries({ queryKey: ["admin", "billing"] });
		} catch (error) {
			setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) });
		} finally {
			setBusy(false);
			setOpen(false);
		}
	};

	return (
		<div className="space-y-2">
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogTrigger render={<Button variant="outline" disabled={busy || running || !mode} />}>
					{busy || running
						? tl("Rattrapage en cours…", "Catching Up…")
						: tl("Rattraper depuis Stripe", "Catch Up from Stripe")}
				</DialogTrigger>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>{tl("Rattraper depuis Stripe", "Catch Up from Stripe")}</DialogTitle>
						<DialogDescription>
							{tl(
								`Mentazia relit chez Stripe (mode ${mode === "live" ? "production" : "test"}), en arrière-plan, les événements des 30 derniers jours et ajoute au journal ceux que le webhook n’a pas reçus. Rien n’est modifié chez Stripe ; relancer ne crée pas de doublon. Le statut des abonnements (actif, impayé, résilié) n’est pas modifié : seul un renvoi des événements par Stripe au webhook le met à jour.`,
								`Mentazia reads the last 30 days of events from Stripe (${mode === "live" ? "live" : "test"} mode), in the background, and adds those the webhook missed to the log. Nothing changes in Stripe; running it again creates no duplicate. Subscription statuses (active, unpaid, canceled) do not change: only Stripe re-sending the events to the webhook updates them.`,
							)}
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
							{tl("Annuler", "Cancel")}
						</Button>
						<Button onClick={run} disabled={busy}>
							{busy ? tl("Rattrapage en cours…", "Catching Up…") : tl("Lancer le rattrapage", "Start Catch-Up")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			{lastBackfill ? <p className="text-xs text-muted-foreground">{lastBackfillText(lastBackfill)}</p> : null}
			<StatusLine message={message} />
		</div>
	);
}

const isoDay = (date: Date) => date.toISOString().slice(0, "yyyy-mm-dd".length);

function firstOfMonth(): string {
	const now = new Date();
	return isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
}

export function ExportsCard() {
	const fromId = useId();
	const toId = useId();
	const [from, setFrom] = useState(firstOfMonth);
	const [to, setTo] = useState(() => isoDay(new Date()));
	const [busy, setBusy] = useState<"events" | "subscriptions" | null>(null);
	const [message, setMessage] = useState<Message>(null);

	const download = async (kind: "events" | "subscriptions") => {
		setBusy(kind);
		setMessage(null);
		try {
			const file = await exportBillingCsvFn({ data: { kind, from, to } });
			downloadCsv(file.filename, file.csv);
			setMessage({ ok: true, text: tl(`Fichier ${file.filename} téléchargé.`, `Downloaded ${file.filename}.`) });
		} catch (error) {
			setMessage({ ok: false, text: error instanceof Error ? error.message : String(error) });
		} finally {
			setBusy(null);
		}
	};

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>{tl("Exports pour la Comptabilité", "Exports for Accounting")}</h2>
				</CardTitle>
				<CardDescription>
					{tl(
						"CSV (UTF-8, virgules). Montants en unités de la devise et en unités mineures ; une ligne par événement Stripe.",
						"CSV (UTF-8, commas). Amounts in currency units and in minor units; one row per Stripe event.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="flex flex-wrap items-end gap-4">
					<div className="flex flex-col gap-1">
						<Label htmlFor={fromId}>{tl("Du", "From")}</Label>
						<Input id={fromId} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
					</div>
					<div className="flex flex-col gap-1">
						<Label htmlFor={toId}>{tl("Au (inclus)", "To (Inclusive)")}</Label>
						<Input id={toId} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
					</div>
					<Button onClick={() => download("events")} disabled={busy !== null || !from || !to}>
						{busy === "events" ? tl("Export…", "Exporting…") : tl("Exporter les événements", "Export Events")}
					</Button>
					<Button variant="outline" onClick={() => download("subscriptions")} disabled={busy !== null}>
						{busy === "subscriptions"
							? tl("Export…", "Exporting…")
							: tl("Exporter les abonnements", "Export Subscriptions")}
					</Button>
				</div>
				<StatusLine message={message} />
			</CardContent>
		</Card>
	);
}
