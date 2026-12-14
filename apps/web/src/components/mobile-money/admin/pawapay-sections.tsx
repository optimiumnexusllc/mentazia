import { COUNTRY_NAMES, mobileMoneyCurrency } from "@workspace/config/mobile-money";
import { getLocale, tl } from "@workspace/i18n";
import type { PawaPayCountry, PawaPayWallet, PublicSigningKey } from "@workspace/lib/mobile-money";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Spinner } from "@workspace/ui/components/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useState } from "react";
import { CopyButton } from "@/components/copy-button";
import {
	type AdminProviderView,
	confirmMobileMoneySigningKeyFn,
	createMobileMoneySigningKeyFn,
	refreshMobileMoneyAccountFn,
	removeMobileMoneySigningKeyFn,
} from "@/server/mobile-money-admin-fn";
import { ConfirmDialog } from "./confirm-dialog";

function when(iso: string | null): string {
	if (!iso) return tl("jamais", "never");
	return new Date(iso).toLocaleString(getLocale() === "en" ? "en-GB" : "fr-FR", {
		dateStyle: "short",
		timeStyle: "short",
	});
}

function countryLabel(country: PawaPayCountry): string {
	const name = country.country ? COUNTRY_NAMES[country.country] : undefined;
	if (!name) return country.alpha3;
	return getLocale() === "en" ? name.en : name.fr;
}

function statusLabel(status: PawaPayWallet["status"]): string {
	if (status === "OPERATIONAL") return tl("en service", "operational");
	if (status === "DELAYED") return tl("retards", "delayed");
	if (status === "CLOSED") return tl("hors service", "down");
	return tl("état inconnu", "status unknown");
}

function limits(wallet: PawaPayWallet): string {
	if (wallet.minAmount === null && wallet.maxAmount === null) return "";
	return ` · ${wallet.minAmount ?? "?"}–${wallet.maxAmount ?? "?"} ${wallet.currency}`;
}

/** Whether customers of this country are offered pawaPay, and why not. */
function offered(country: PawaPayCountry, open: string[]): string {
	if (country.country && open.includes(country.country)) return tl("Oui", "Yes");
	if (!country.country) return tl("Non : pays inconnu de Mentazia", "No: country unknown to Mentazia");
	const currencies = [...new Set(country.wallets.map((wallet) => wallet.currency))].join(", ");
	if (!mobileMoneyCurrency(country.country)) {
		return tl(
			`Non : pas de prix en ${currencies || "devise locale"} (currency.ts)`,
			`No: no prices in ${currencies || "the local currency"} (currency.ts)`,
		);
	}
	return tl("Non : pas de dépôt ouvert dans la devise du pays", "No: no deposits open in the country’s currency");
}

function availabilityOf(config: AdminProviderView, country: PawaPayCountry, wallet: PawaPayWallet) {
	const live = config.account?.availability.find(
		(entry) => entry.alpha3 === country.alpha3 && entry.provider === wallet.provider,
	);
	return live?.status ?? wallet.status;
}

/** Countries and wallets read from the pawaPay account: nothing to tick, the account decides. */
export function PawaPayAccountSection({ config, onChange }: { config: AdminProviderView; onChange: () => void }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const account = config.account?.config ?? null;

	const refresh = async () => {
		setBusy(true);
		setError(null);
		try {
			await refreshMobileMoneyAccountFn({ data: { provider: config.provider } });
			onChange();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="space-y-3 border-t pt-4">
			<div className="flex flex-wrap items-center gap-2">
				<p className="text-sm font-medium">
					{tl("Pays et opérateurs ouverts sur le compte", "Countries and Operators Open on the Account")}
				</p>
				<Button size="sm" variant="outline" disabled={!config.configured || busy} onClick={() => void refresh()}>
					{busy ? <Spinner /> : null}
					{tl("Relire depuis pawaPay", "Read Again From pawaPay")}
				</Button>
			</div>
			<p className="text-xs text-muted-foreground">
				{tl(
					`Lu dans la configuration active du compte (${when(config.account?.configAt ?? null)}), disponibilité des opérateurs ${when(config.account?.availabilityAt ?? null)}. Le worker relit la disponibilité toutes les 10 minutes et la configuration toutes les 6 heures. Les clients ne voient que les pays dont la devise a un prix dans Mentazia.`,
					`Read from the account’s active configuration (${when(config.account?.configAt ?? null)}), operator availability ${when(config.account?.availabilityAt ?? null)}. The worker reads availability again every 10 minutes and the configuration every 6 hours. Customers only see countries whose currency has a price in Mentazia.`,
				)}
			</p>
			{error && (
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}
			{account ? (
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Pays", "Country")}</TableHead>
							<TableHead>{tl("Opérateurs (dépôts)", "Operators (Deposits)")}</TableHead>
							<TableHead>{tl("Proposé aux clients", "Offered to Customers")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{account.countries.map((country) => (
							<TableRow key={country.alpha3}>
								<TableCell>{countryLabel(country)}</TableCell>
								<TableCell className="text-xs">
									{country.wallets.length === 0
										? tl("aucun dépôt ouvert", "no deposits open")
										: country.wallets.map((wallet) => (
												<span key={`${wallet.provider}-${wallet.currency}`} className="block">
													{wallet.name} ({statusLabel(availabilityOf(config, country, wallet))}){limits(wallet)}
												</span>
											))}
								</TableCell>
								<TableCell className="text-xs">{offered(country, config.supportedCountries)}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			) : (
				<p className="text-sm text-muted-foreground">
					{tl(
						"Pas encore lu : enregistrez le jeton puis « Tester la connexion ».",
						"Not read yet: save the token, then “Test Connection”.",
					)}
				</p>
			)}
		</div>
	);
}

function signatureSettings(config: AdminProviderView): string {
	const account = config.account?.config;
	if (!account) return "";
	const yesNo = (value: boolean | null) => {
		if (value === null) return tl("inconnu", "unknown");
		return value ? tl("oui", "yes") : tl("non", "no");
	};
	return tl(
		`Réglages lus chez pawaPay : requêtes signées seulement : ${yesNo(account.signedRequestsOnly)} · callbacks signés : ${yesNo(account.signedCallbacks)}.`,
		`Settings read from pawaPay: signed requests only: ${yesNo(account.signedRequestsOnly)} · signed callbacks: ${yesNo(account.signedCallbacks)}.`,
	);
}

type SigningAction = "create" | "confirm" | "remove-pending" | "remove-active" | null;

function signingError(cause: unknown): string {
	const message = cause instanceof Error ? cause.message : String(cause);
	if (message.includes("signing_key_refused")) {
		return tl(
			"pawaPay ne reconnaît pas cette clé (HTTP_SIGNATURE_ERROR) : vérifiez qu’elle est ajoutée sous ce nom exact dans le bon environnement. La clé reste en attente.",
			"pawaPay does not recognize this key (HTTP_SIGNATURE_ERROR): check that it was added under this exact name in the right environment. The key stays pending.",
		);
	}
	if (message.includes("signing_key_unchecked")) {
		return tl(
			"pawaPay n’a pas pu confirmer la clé (injoignable ou réponse inattendue) : la clé reste en attente, réessayez.",
			"pawaPay could not confirm the key (unreachable or unexpected answer): the key stays pending, try again.",
		);
	}
	return message;
}

/** What pawaPay said when the key in use was confirmed. */
function keyCheckText(check: PublicSigningKey["check"]): string | null {
	if (!check) return null;
	if (check.result === "accepted") {
		return tl(
			`Vérifiée auprès de pawaPay le ${when(check.at)} : une requête signée a passé son contrôle de signature.`,
			`Checked with pawaPay on ${when(check.at)}: a signed request passed its signature check.`,
		);
	}
	return tl(
		"Non vérifiée auprès de pawaPay : le compte n’exigeait pas les requêtes signées à la confirmation, pawaPay ne pouvait donc rien en dire. Cochez « n’accepter que les requêtes signées » puis reconfirmez une nouvelle clé pour la faire vérifier.",
		"Not checked with pawaPay: the account did not require signed requests when it was confirmed, so pawaPay could not tell. Tick “accept only signed requests”, then confirm a new key to have it checked.",
	);
}

function PublicKeyBlock({ keyId, pem }: { keyId: string; pem: string }) {
	return (
		<div className="space-y-1">
			<p className="text-xs">
				{tl("Nom de la clé (keyid) :", "Key name (keyid):")} <code className="rounded bg-muted px-1">{keyId}</code>
			</p>
			<div className="flex items-start gap-2">
				<pre className="min-w-0 flex-1 overflow-x-auto rounded bg-muted p-2 text-xs">{pem}</pre>
				<CopyButton value={pem} label={tl("la clé publique", "the public key")} />
			</div>
		</div>
	);
}

/**
 * Our key for signed requests: Mentazia keeps the private half sealed, the
 * administrator puts the public half in the pawaPay dashboard, then confirms here.
 */
export function PawaPaySigningSection({ config, onChange }: { config: AdminProviderView; onChange: () => void }) {
	const [action, setAction] = useState<SigningAction>(null);
	const active = config.signing?.active ?? null;
	const pending = config.signing?.pending ?? null;
	const live = config.mode === "live";

	const run = async (confirmText: string) => {
		const data = { provider: config.provider, confirmText };
		if (action === "create") await createMobileMoneySigningKeyFn({ data });
		if (action === "confirm" && pending) {
			await confirmMobileMoneySigningKeyFn({ data: { ...data, keyId: pending.keyId } }).catch((cause: unknown) => {
				throw new Error(signingError(cause));
			});
		}
		if (action === "remove-pending") await removeMobileMoneySigningKeyFn({ data: { ...data, which: "pending" } });
		if (action === "remove-active") await removeMobileMoneySigningKeyFn({ data: { ...data, which: "active" } });
		onChange();
	};

	const dialog: Record<Exclude<SigningAction, null>, { title: string; description: string; label: string }> = {
		create: {
			title: tl("Créer une clé de signature", "Create a Signing Key"),
			description: tl(
				"Mentazia crée une paire de clés ECDSA P-256. La clé privée reste chiffrée sur le serveur ; la clé publique s’affiche pour être ajoutée dans pawaPay. Les requêtes ne seront signées qu’après votre confirmation.",
				"Mentazia creates an ECDSA P-256 key pair. The private key stays encrypted on the server; the public key is shown so you can add it in pawaPay. Requests are signed only after you confirm.",
			),
			label: tl("Créer", "Create"),
		},
		confirm: {
			title: tl("Signer les requêtes avec cette clé", "Sign Requests With This Key"),
			description: tl(
				"Confirmez seulement si la clé publique est bien ajoutée dans pawaPay sous ce nom. Si le compte n’accepte que les requêtes signées, Mentazia envoie d’abord une requête signée vide pour vérifier que pawaPay connaît la clé, et ne l’active que s’il la reconnaît.",
				"Confirm only if the public key was added in pawaPay under this name. If the account accepts only signed requests, Mentazia first sends an empty signed request to check that pawaPay knows the key, and turns it on only if it does.",
			),
			label: tl("Confirmer", "Confirm"),
		},
		"remove-pending": {
			title: tl("Abandonner la nouvelle clé", "Discard the New Key"),
			description: tl("La clé en attente est effacée.", "The pending key is erased."),
			label: tl("Abandonner", "Discard"),
		},
		"remove-active": {
			title: tl("Arrêter de signer les requêtes", "Stop Signing Requests"),
			description: tl(
				"Si pawaPay n’accepte que les requêtes signées, les paiements et remboursements seront refusés jusqu’à une nouvelle clé.",
				"If pawaPay accepts only signed requests, payments and refunds will be refused until there is a new key.",
			),
			label: tl("Arrêter", "Stop"),
		},
	};

	return (
		<div className="space-y-3 border-t pt-4">
			<p className="text-sm font-medium">{tl("Signature des requêtes", "Request Signing")}</p>
			<p className="text-xs text-muted-foreground">
				{tl(
					"Recommandé : Mentazia signe ses demandes de paiement et de remboursement (RFC 9421). Dans pawaPay › Configuration système › Sécurité de l’API, « Ajouter une clé publique », collez la clé ci-dessous avec le même nom, puis cochez « n’accepter que les requêtes signées » et activez les callbacks signés. Mentazia refuse tout callback non signé.",
					"Recommended: Mentazia signs its payment and refund requests (RFC 9421). In pawaPay › System configuration › API security, “Add public key”, paste the key below under the same name, then tick “accept only signed requests” and turn on signed callbacks. Mentazia refuses any unsigned callback.",
				)}
			</p>
			{config.account?.config && <p className="text-xs">{signatureSettings(config)}</p>}
			{active ? (
				<div className="space-y-2">
					<p className="text-sm">
						{tl(
							`Les requêtes sont signées avec cette clé (créée ${when(active.createdAt)}).`,
							`Requests are signed with this key (created ${when(active.createdAt)}).`,
						)}
					</p>
					{keyCheckText(active.check) && <p className="text-xs">{keyCheckText(active.check)}</p>}
					<PublicKeyBlock keyId={active.keyId} pem={active.publicKeyPem} />
				</div>
			) : (
				<p className="text-sm">{tl("Les requêtes ne sont pas signées.", "Requests are not signed.")}</p>
			)}
			{pending && (
				<Alert>
					<AlertDescription className="space-y-2">
						<p>
							{tl(
								"Nouvelle clé en attente : ajoutez-la dans pawaPay, puis confirmez. L’ancienne clé continue de signer d’ici là ; retirez-la de pawaPay après la confirmation.",
								"New key pending: add it in pawaPay, then confirm. The old key keeps signing until then; remove it from pawaPay after confirming.",
							)}
						</p>
						<PublicKeyBlock keyId={pending.keyId} pem={pending.publicKeyPem} />
						<div className="flex flex-wrap gap-2">
							<Button size="sm" onClick={() => setAction("confirm")}>
								{tl("Clé ajoutée dans pawaPay", "Key Added in pawaPay")}
							</Button>
							<Button size="sm" variant="ghost" onClick={() => setAction("remove-pending")}>
								{tl("Abandonner", "Discard")}
							</Button>
						</div>
					</AlertDescription>
				</Alert>
			)}
			<div className="flex flex-wrap gap-2">
				<Button size="sm" variant="outline" disabled={!config.configured} onClick={() => setAction("create")}>
					{active ? tl("Nouvelle clé (rotation)", "New Key (Rotation)") : tl("Créer une clé", "Create a Key")}
				</Button>
				{active && (
					<Button size="sm" variant="ghost" onClick={() => setAction("remove-active")}>
						{tl("Arrêter de signer", "Stop Signing")}
					</Button>
				)}
			</div>
			{action && (
				<ConfirmDialog
					open
					title={dialog[action].title}
					description={dialog[action].description}
					subject={config.provider}
					live={live}
					actionLabel={dialog[action].label}
					destructive={action === "remove-active"}
					onConfirm={run}
					onClose={() => setAction(null)}
				/>
			)}
		</div>
	);
}
