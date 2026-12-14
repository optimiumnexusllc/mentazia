import { useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { useState } from "react";
import type { WebhookStatus } from "@/server/billing-config-core";
import { repairWebhookFn } from "@/server/billing-config-fn";
import { dateTime, localized } from "./billing-format";
import { ConfirmActionDialog, type LiveProofs } from "./confirm-action-dialog";

type Issue = NonNullable<WebhookStatus["inspection"]>["issues"][number];
type Action = WebhookStatus["repairPlan"][number];

const ISSUE_TEXT: { [K in Issue["code"]]: (issue: Extract<Issue, { code: K }>) => string } = {
	absent: () =>
		tl(
			"Aucun webhook ne pointe vers Mentazia : les abonnements ne seront pas activés.",
			"No webhook points at Mentazia: subscriptions will not be activated.",
		),
	duplicate: (issue) =>
		tl(
			`${issue.ids.length} webhooks pointent vers la même adresse : chaque événement serait reçu plusieurs fois.`,
			`${issue.ids.length} webhooks point at the same address: each event would arrive several times.`,
		),
	"missing-events": (issue) =>
		tl(`Événements manquants : ${issue.events.join(", ")}.`, `Missing events: ${issue.events.join(", ")}.`),
	"all-events": () =>
		tl(
			"Le webhook reçoit tous les événements : inutile et plus lourd ; la réparation le limite à la liste nécessaire.",
			"The webhook receives every event: needless load; the repair narrows it to the needed list.",
		),
	disabled: () => tl("Le webhook est désactivé dans Stripe.", "The webhook is disabled in Stripe."),
	"api-version": (issue) =>
		tl(
			`Version d’API ${issue.actual ?? "par défaut du compte"} au lieu de ${issue.expected} : le webhook sera recréé (Stripe ne permet pas de la changer).`,
			`API version ${issue.actual ?? "account default"} instead of ${issue.expected}: the webhook will be recreated (Stripe cannot change it).`,
		),
	"wrong-url": (issue) =>
		tl(`Le webhook de Mentazia pointe vers ${issue.url}.`, `Mentazia’s webhook points at ${issue.url}.`),
	"other-origin": (issue) =>
		tl(
			`Un autre webhook (${issue.id}) vise ${issue.url} : sans doute une autre instance ; il n’est pas modifié.`,
			`Another webhook (${issue.id}) targets ${issue.url}: likely another instance; it is left alone.`,
		),
	"secret-not-stored": () =>
		tl(
			"Mentazia ne connaît pas le secret de ce webhook (créé à la main) : la réparation en crée un nouveau dont le secret est conservé chiffré.",
			"Mentazia does not know this webhook’s secret (made by hand): the repair creates a new one whose secret is kept encrypted.",
		),
};

function issueText(issue: Issue): string {
	return (ISSUE_TEXT[issue.code] as (value: Issue) => string)(issue);
}

function actionText(action: Action): string {
	if (action.kind === "create") {
		return tl(`Créer un webhook vers ${action.url}`, `Create a webhook to ${action.url}`);
	}
	if (action.kind === "update") {
		return tl(
			`Corriger ${action.id} (adresse, événements, activation)`,
			`Fix ${action.id} (address, events, enabled state)`,
		);
	}
	return tl(`Supprimer ${action.id} (${action.url})`, `Delete ${action.id} (${action.url})`);
}

const SECRET_SOURCE = {
	stored: () =>
		tl(
			"Secret créé par cette page, conservé chiffré (prioritaire)",
			"Secret created by this page, kept encrypted (used first)",
		),
	env: () => tl("Variable STRIPE_WEBHOOK_SECRET (secours)", "STRIPE_WEBHOOK_SECRET variable (fallback)"),
	none: () => tl("Aucun : les webhooks sont refusés", "None: webhooks are refused"),
};

function LastDelivery({ status }: { status: WebhookStatus }) {
	const last = status.stored?.lastEvent;
	if (!last) {
		return (
			<p className="text-sm text-muted-foreground">
				{status.lastWebhookAt
					? tl(
							`Dernier événement reçu par le webhook (journal des paiements) : ${dateTime(status.lastWebhookAt)}.`,
							`Last event received through the webhook (payment log): ${dateTime(status.lastWebhookAt)}.`,
						)
					: tl("Aucun événement reçu par le webhook pour l’instant.", "No event received through the webhook yet.")}
			</p>
		);
	}
	const via = {
		stored: tl("secret conservé", "stored secret"),
		previous: tl("ancien secret (rotation)", "previous secret (rotation)"),
		env: "STRIPE_WEBHOOK_SECRET",
	};
	return (
		<p className="text-sm">
			{tl("Dernier événement reçu :", "Last event received:")} <span className="font-mono">{last.type}</span>,{" "}
			{dateTime(last.at)} ({last.secret ? via[last.secret] : "—"})
		</p>
	);
}

function WebhookFacts({ status }: { status: WebhookStatus }) {
	const inspection = status.inspection;
	return (
		<>
			<dl className="space-y-1">
				<div>
					<dt className="inline text-muted-foreground">{tl("Adresse : ", "Address: ")}</dt>
					<dd className="inline font-mono break-all">
						{status.url ??
							tl(
								"APP_URL doit être une adresse HTTPS publique (pas localhost) pour recevoir les webhooks.",
								"APP_URL must be a public HTTPS address (not localhost) to receive webhooks.",
							)}
					</dd>
				</div>
				<div>
					<dt className="inline text-muted-foreground">{tl("Secret de signature : ", "Signing secret: ")}</dt>
					<dd className="inline">{SECRET_SOURCE[status.secretSource]()}</dd>
				</div>
				{status.envSecretIgnored ? (
					<div className="rounded-md border border-amber-400 bg-amber-50 p-2 text-amber-950" role="note">
						{tl(
							"STRIPE_WEBHOOK_SECRET est encore définie dans l’environnement du serveur, mais n’est plus acceptée depuis que le secret créé ici est conservé. Retirez cette variable.",
							"STRIPE_WEBHOOK_SECRET is still set in the server environment but is no longer accepted since the secret created here is stored. Remove that variable.",
						)}
					</div>
				) : null}
				{status.stored?.secretUnreadable ? (
					<div className="rounded-md border border-red-400 bg-red-50 p-2 text-red-950" role="alert">
						{tl(
							"Le secret conservé ne peut plus être déchiffré : BETTER_AUTH_SECRET a changé depuis sa création. Les livraisons ne sont acceptées qu’avec STRIPE_WEBHOOK_SECRET si elle est définie. Cliquez sur « Réparer le Webhook » : un nouveau webhook est créé et son secret conservé.",
							"The stored secret can no longer be decrypted: BETTER_AUTH_SECRET changed since it was created. Deliveries are only accepted with STRIPE_WEBHOOK_SECRET, if set. Click “Repair Webhook”: a new webhook is created and its secret stored.",
						)}
					</div>
				) : null}
				{status.stored?.rotationGraceUntil ? (
					<div className="text-muted-foreground">
						{tl(
							`L’ancien secret reste accepté jusqu’à ${dateTime(status.stored.rotationGraceUntil)}.`,
							`The previous secret is still accepted until ${dateTime(status.stored.rotationGraceUntil)}.`,
						)}
					</div>
				) : null}
			</dl>
			{status.listError ? (
				<p className="text-destructive">
					{tl("Lecture des webhooks impossible :", "Could not read webhooks:")} {status.listError}
				</p>
			) : null}
			{inspection ? (
				<div className="space-y-2">
					<p className="flex items-center gap-2">
						{inspection.healthy ? (
							<Badge variant="secondary">{tl("Fonctionnel", "Working")}</Badge>
						) : (
							<Badge variant="destructive">{tl("À réparer", "Needs Repair")}</Badge>
						)}
						{inspection.current ? <span className="font-mono text-xs">{inspection.current.id}</span> : null}
					</p>
					{inspection.issues.length > 0 ? (
						<ul className="list-disc space-y-1 pl-5">
							{inspection.issues.map((issue) => (
								<li key={`${issue.code}-${"id" in issue ? issue.id : ""}`}>{issueText(issue)}</li>
							))}
						</ul>
					) : null}
				</div>
			) : null}
		</>
	);
}

export function WebhookCard({ status }: { status: WebhookStatus }) {
	const queryClient = useQueryClient();
	const [dialog, setDialog] = useState<"repair" | "rotate" | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [done, setDone] = useState<string | null>(null);
	const inspection = status.inspection;
	const canAct = status.url !== null && inspection !== null;

	const run = async (proofs: LiveProofs) => {
		if (!dialog) return;
		setBusy(true);
		setError(null);
		try {
			const result = await repairWebhookFn({ data: { rotate: dialog === "rotate", ...proofs } });
			if (!result.ok) {
				setError(localized(result.message));
				return;
			}
			setDone(
				result.value.actions.length === 0
					? tl("Le webhook était déjà conforme.", "The webhook was already correct.")
					: tl(
							`Webhook prêt (${result.value.endpointId}). ${result.value.deleted.length} ancien(s) supprimé(s).`,
							`Webhook ready (${result.value.endpointId}). ${result.value.deleted.length} old one(s) deleted.`,
						),
			);
			setDialog(null);
			await queryClient.invalidateQueries({ queryKey: ["admin", "billing"] });
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Webhook", "Webhook")}</CardTitle>
				<CardDescription>
					{tl(
						"Stripe prévient Mentazia de chaque paiement et changement d’abonnement par ce webhook. Sans lui, un client qui paie n’est pas activé.",
						"Stripe tells Mentazia about every payment and subscription change through this webhook. Without it, a paying customer is not activated.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5 text-sm">
				<WebhookFacts status={status} />
				<LastDelivery status={status} />
				{status.recentEvents ? (
					<ul className="space-y-0.5 text-xs text-muted-foreground">
						{status.recentEvents.map((event) => (
							<li key={event.id}>
								<span className="font-mono">{event.type}</span> · {dateTime(event.receivedAt)}
								{event.status ? ` · ${event.status}` : ""}
								{event.source === "backfill" ? ` · ${tl("rattrapage", "catch-up")}` : ""}
							</li>
						))}
					</ul>
				) : null}
				<details>
					<summary className="cursor-pointer">
						{tl(
							`Événements demandés (${status.requiredEvents.length})`,
							`Requested Events (${status.requiredEvents.length})`,
						)}
					</summary>
					<ul className="mt-2 space-y-1 pl-4">
						{status.requiredEvents.map((event) => (
							<li key={event.type}>
								<span className="font-mono">{event.type}</span> : {localized(event.why)}
							</li>
						))}
					</ul>
				</details>
				<div className="flex flex-wrap items-center gap-2">
					<Button onClick={() => setDialog("repair")} disabled={!canAct || status.repairPlan.length === 0}>
						{inspection?.current
							? tl("Réparer le webhook", "Repair Webhook")
							: tl("Créer le webhook", "Create Webhook")}
					</Button>
					<Button
						variant="outline"
						onClick={() => setDialog("rotate")}
						disabled={!canAct || status.secretSource !== "stored"}
					>
						{tl("Renouveler le secret", "Rotate Secret")}
					</Button>
					{canAct && status.repairPlan.length === 0 ? (
						<span className="text-muted-foreground">{tl("Rien à réparer.", "Nothing to repair.")}</span>
					) : null}
				</div>
				<p role="status" className="text-muted-foreground">
					{done ?? ""}
				</p>
				<TestEventHelp />
			</CardContent>
			<ConfirmActionDialog
				open={dialog !== null}
				mode={status.mode}
				title={
					dialog === "rotate"
						? tl("Renouveler le secret du webhook", "Rotate the Webhook Secret")
						: tl("Créer ou réparer le webhook", "Create or Repair the Webhook")
				}
				actionLabel={dialog === "rotate" ? tl("Renouveler", "Rotate") : tl("Appliquer", "Apply")}
				busy={busy}
				error={error}
				onConfirm={run}
				onClose={() => {
					setDialog(null);
					setError(null);
				}}
			>
				{dialog === "rotate" ? (
					<p>
						{tl(
							"Un nouveau webhook est créé et son secret conservé chiffré, puis l’ancien est supprimé. Les événements suivants vont au nouveau ; ceux déjà signés avec l’ancien secret restent acceptés 15 minutes. En revanche, la suppression annule les nouvelles tentatives que Stripe gardait en attente pour l’ancien webhook : si des livraisons échouaient récemment, renvoyez ces événements depuis Stripe (Workbench › Webhooks) après la rotation.",
							"A new webhook is created and its secret kept encrypted, then the old one is deleted. Later events go to the new one; those already signed with the old secret stay accepted for 15 minutes. Deleting the old webhook does cancel the retries Stripe still had pending for it: if deliveries were failing recently, resend those events from Stripe (Workbench › Webhooks) after the rotation.",
						)}
					</p>
				) : (
					<ul className="list-disc space-y-1 pl-5">
						{status.repairPlan.map((action) => (
							<li key={`${action.kind}-${"id" in action ? action.id : action.url}`}>{actionText(action)}</li>
						))}
					</ul>
				)}
			</ConfirmActionDialog>
		</Card>
	);
}

function TestEventHelp() {
	return (
		<details className="text-muted-foreground">
			<summary className="cursor-pointer">{tl("Envoyer un événement de test", "Send a Test Event")}</summary>
			<div className="mt-2 space-y-1">
				<p>
					{tl(
						"Avec une clé de test et la Stripe CLI connectée au même compte :",
						"With a test key and the Stripe CLI signed in to the same account:",
					)}
				</p>
				<pre className="overflow-x-auto rounded bg-muted p-2 font-mono text-xs">
					stripe trigger customer.subscription.updated
				</pre>
				<p>
					{tl(
						"Rechargez la page : « Dernier événement reçu » doit afficher ce type. Stripe l’envoie à tous les webhooks du compte.",
						"Reload the page: “Last event received” should show this type. Stripe sends it to every webhook of the account.",
					)}
				</p>
			</div>
		</details>
	);
}
