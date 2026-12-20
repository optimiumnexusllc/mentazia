import { useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useState } from "react";
import type { PricePreview } from "@/server/billing-config-core";
import { runPriceSyncFn } from "@/server/billing-config-fn";
import { localized, minorMoney } from "./billing-format";
import { ConfirmActionDialog, type LiveProofs } from "./confirm-action-dialog";

type Row = PricePreview["rows"][number];
type Cell = Row["cells"][number];
type SyncAction = PricePreview["actions"][number];

const CURRENCIES = ["usd", "eur", "xof", "xaf"] as const;
const CURRENCY_HEADERS: Record<(typeof CURRENCIES)[number], string> = {
	usd: "USD",
	eur: "EUR",
	xof: "FCFA (BCEAO)",
	xaf: "FCFA (BEAC)",
};

const STATUS_LABEL: Record<Row["status"], () => string> = {
	ok: () => tl("À jour", "Up to Date"),
	absent: () => tl("Absent", "Missing"),
	changed: () => tl("Montant différent", "Amount Differs"),
	archived: () => tl("Archivé", "Archived"),
	currencies: () => tl("Devise manquante", "Currency Missing"),
};

const PROBLEM_LABEL: Record<Row["problems"][number], () => string> = {
	absent: () => tl("aucun prix avec cette clé", "no price with this key"),
	archived: () => tl("prix archivé", "price archived"),
	interval: () => tl("période différente", "different interval"),
	"default-currency": () => tl("devise principale autre que USD", "default currency other than USD"),
	"product-archived": () => tl("produit archivé", "product archived"),
};

function CellView({ cell }: { cell: Cell }) {
	const expected = minorMoney(cell.expected, cell.currency);
	if (cell.status === "ok") return <span>{expected}</span>;
	if (cell.status === "absent") return <span className="text-muted-foreground">{expected}</span>;
	return (
		<span className="font-medium text-amber-900">
			{cell.actual === null ? (
				tl("absente", "missing")
			) : (
				<del>
					<span className="sr-only">{tl("Dans Stripe : ", "In Stripe: ")}</span>
					{minorMoney(cell.actual, cell.currency)}
				</del>
			)}
			<span className="block">
				{tl("code :", "code:")} {expected}
			</span>
		</span>
	);
}

function intervalLabel(interval: string): string {
	return interval === "year" ? tl("par an", "per year") : tl("par mois", "per month");
}

function actionText(action: SyncAction, preview: PricePreview): string {
	if (action.kind === "create-product")
		return tl(`Créer le produit « ${action.name} »`, `Create product “${action.name}”`);
	if (action.kind === "reactivate-product")
		return tl(`Réactiver le produit ${action.productId}`, `Reactivate product ${action.productId}`);
	if (action.kind === "add-currencies") {
		return tl(
			`Ajouter les devises manquantes à ${action.lookupKey}`,
			`Add the missing currencies to ${action.lookupKey}`,
		);
	}
	if (action.kind === "reactivate-price")
		return tl(`Réactiver le prix ${action.lookupKey}`, `Reactivate price ${action.lookupKey}`);
	if (action.kind === "portal-proration") {
		return tl(
			`Régler le portail client (${action.configurationId}) pour facturer immédiatement la différence d’un changement d’offre`,
			`Set the customer portal (${action.configurationId}) to invoice a plan change’s difference at once`,
		);
	}
	if (action.kind === "tag-price") {
		return tl(
			`Marquer le prix ${action.priceId} comme ${action.lookupKey}, pour le reconnaître même sans clé`,
			`Tag price ${action.priceId} as ${action.lookupKey}, so it is recognized even without its key`,
		);
	}
	if (!action.replaces) return tl(`Créer le prix ${action.lookupKey}`, `Create price ${action.lookupKey}`);
	const subscribers = preview.subscribers[action.replaces];
	const count = subscribers ? `${subscribers.capped ? "≥ " : ""}${subscribers.count}` : "?";
	return tl(
		`Créer un nouveau prix ${action.lookupKey} et lui transférer la clé. ${count} abonnement(s) restent sur l’ancien prix ${action.replaces}, continuent de payer l’ancien montant et gardent leur offre et leur module.`,
		`Create a new ${action.lookupKey} price and move the key to it. ${count} subscription(s) stay on the old price ${action.replaces}, keep paying the old amount and keep their plan and add-on.`,
	);
}

/** Shown until the portal invoices plan changes at once: until then an upgrade's rights are not paid for. */
function PortalWarning({ portal }: { portal: PricePreview["portal"] }) {
	if (portal.status === "ok") return null;
	const text =
		portal.status === "missing"
			? tl(
					"Bloquant avant la mise en production : aucun portail client n’est enregistré dans Stripe. Ouvrez Paramètres › Facturation › Portail client dans le tableau de bord Stripe, enregistrez-le avec « Facturer immédiatement le prorata » pour les changements d’abonnement, puis rechargez cette page.",
					"Blocking before going live: no customer portal is saved in Stripe. Open Settings › Billing › Customer portal in the Stripe dashboard, save it with “Invoice prorations immediately” for subscription changes, then reload this page.",
				)
			: portal.status === "unreadable"
				? tl(
						`Bloquant avant la mise en production : la configuration du portail client est illisible (${portal.message}). La clé doit avoir l’accès en écriture au portail client.`,
						`Blocking before going live: the customer portal configuration cannot be read (${portal.message}). The key needs write access to the customer portal.`,
					)
				: tl(
						`Bloquant avant la mise en production : le portail client ne facture pas immédiatement un changement d’offre (prorata « ${portal.proration ?? "none"} »). Les droits d’une offre supérieure seraient accordés avant d’être payés. La synchronisation corrige ce réglage.`,
						`Blocking before going live: the customer portal does not invoice a plan change at once (proration “${portal.proration ?? "none"}”). A higher plan’s rights would be granted before being paid. Synchronizing fixes this setting.`,
					);
	return (
		<p role="alert" className="rounded-md border border-destructive bg-destructive/5 p-3 text-destructive">
			{text}
		</p>
	);
}

export function PricesCard({ preview }: { preview: PricePreview }) {
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [done, setDone] = useState<string | null>(null);
	const replacing = preview.actions.filter((action) => action.kind === "create-price" && action.replaces);

	const run = async (proofs: LiveProofs) => {
		setBusy(true);
		setError(null);
		try {
			const result = await runPriceSyncFn({ data: { fingerprint: preview.fingerprint, ...proofs } });
			if (!result.ok) {
				setError(localized(result.message));
				if (result.refusal === "plan-changed") await queryClient.invalidateQueries({ queryKey: ["admin", "billing"] });
				return;
			}
			setDone(
				result.value.failed
					? tl(
							`${result.value.done.length} étape(s) faite(s), puis échec : ${result.value.failed.message}. Relancez après correction : les étapes faites ne seront pas refaites.`,
							`${result.value.done.length} step(s) done, then failed: ${result.value.failed.message}. Run again once fixed: finished steps will not be repeated.`,
						)
					: tl(`${result.value.done.length} étape(s) faite(s).`, `${result.value.done.length} step(s) done.`),
			);
			setOpen(false);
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
				<CardTitle>{tl("Prix : code et Stripe", "Prices: Code and Stripe")}</CardTitle>
				<CardDescription>
					{tl(
						"Les montants sont définis dans le code (offres et module complémentaire). Chaque ligne compare le prix Stripe qui porte la clé de recherche avec ce montant, dans chaque devise.",
						"Amounts are set in the code (plans and add-on). Each row compares the Stripe price holding the lookup key with that amount, in each currency.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				<PortalWarning portal={preview.portal} />
				<div className="overflow-x-auto">
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Offre", "Plan")}</TableHead>
								{CURRENCIES.map((currency) => (
									<TableHead key={currency} className="text-right">
										{CURRENCY_HEADERS[currency]}
									</TableHead>
								))}
								<TableHead>{tl("État", "Status")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{preview.rows.map((row) => (
								<TableRow key={row.desired.lookupKey} className={row.status === "ok" ? undefined : "bg-amber-50"}>
									<TableCell className="align-top">
										<p className="font-medium">{row.desired.productName}</p>
										<p className="text-xs text-muted-foreground">
											{intervalLabel(row.desired.interval)} · <span className="font-mono">{row.desired.lookupKey}</span>
										</p>
									</TableCell>
									{row.cells.map((cell) => (
										<TableCell key={cell.currency} className="text-right align-top tabular-nums">
											<CellView cell={cell} />
										</TableCell>
									))}
									<TableCell className="align-top">
										<Badge variant={row.status === "ok" ? "secondary" : "outline"}>{STATUS_LABEL[row.status]()}</Badge>
										{row.problems.length > 0 ? (
											<p className="mt-1 text-xs text-muted-foreground">
												{row.problems.map((problem) => PROBLEM_LABEL[problem]()).join(", ")}
											</p>
										) : null}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</div>
				{preview.actions.length === 0 ? (
					<p>
						{tl(
							"Stripe est à jour avec le code : rien à synchroniser.",
							"Stripe matches the code: nothing to synchronize.",
						)}
					</p>
				) : (
					<div className="space-y-2">
						<h3 className="font-medium">{tl("Ce que fera la synchronisation", "What Synchronizing Will Do")}</h3>
						<ol className="list-decimal space-y-1 pl-5">
							{preview.actions.map((action, index) => (
								<li key={`${action.kind}-${index}`}>{actionText(action, preview)}</li>
							))}
						</ol>
						{replacing.length > 0 ? (
							<p className="rounded-md border border-amber-400 bg-amber-50 p-3 text-amber-950">
								{tl(
									"Les prix Stripe ne se modifient pas : un nouveau montant crée un nouveau prix pour les nouveaux clients. Les abonnés existants restent sur l’ancien prix, toujours reconnus (chaque prix est enregistré avant le transfert de sa clé), sans double facturation. Pour les faire passer au nouveau montant, modifiez l’article de leur abonnement dans Stripe (remplacer le prix, pas en ajouter un).",
									"Stripe prices cannot be edited: a new amount creates a new price for new customers. Existing subscribers stay on the old price, still recognized (each price is recorded before its key moves), with no double billing. To move them to the new amount, change their subscription’s item in Stripe (replace the price, do not add one).",
								)}
							</p>
						) : null}
						<Button onClick={() => setOpen(true)}>{tl("Synchroniser", "Synchronize")}</Button>
					</div>
				)}
				<p role="status" className="text-muted-foreground">
					{done ?? ""}
				</p>
			</CardContent>
			<ConfirmActionDialog
				open={open}
				mode={preview.mode}
				title={tl("Synchroniser les prix", "Synchronize Prices")}
				actionLabel={tl("Synchroniser", "Synchronize")}
				busy={busy}
				error={error}
				onConfirm={run}
				onClose={() => {
					setOpen(false);
					setError(null);
				}}
			>
				<p>
					{tl(
						`${preview.actions.length} étape(s), exactement celles de l’aperçu. Si Stripe a changé entre-temps, rien n’est fait et l’aperçu est recalculé.`,
						`${preview.actions.length} step(s), exactly those of the preview. If Stripe changed in the meantime, nothing is done and the preview is refreshed.`,
					)}
				</p>
			</ConfirmActionDialog>
		</Card>
	);
}
