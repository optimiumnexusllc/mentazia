import { IconAlertTriangle, IconFlask } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import type { connectionStatus } from "@/server/billing-config-core";
import { localized } from "./billing-format";

export type ConnectionData = Awaited<ReturnType<typeof connectionStatus>>;
type Connection = Extract<ConnectionData, { configured: true }>["connection"];

/** The mode, told by words and an icon as well as colour, across the whole page width. */
export function ModeBand({ mode }: { mode: "test" | "live" }) {
	if (mode === "live") {
		return (
			<div className="flex items-start gap-3 rounded-lg border-2 border-red-700 bg-red-700 px-4 py-3 text-white">
				<IconAlertTriangle className="mt-0.5 size-6 shrink-0" aria-hidden />
				<div>
					<p className="text-lg font-semibold">{tl("Mode live : paiements réels", "Live Mode: Real Payments")}</p>
					<p className="text-sm">
						{tl(
							"Chaque action de cette page modifie votre vrai compte Stripe. Elles demandent LIVE, votre mot de passe et une connexion récente.",
							"Every action on this page changes your real Stripe account. They ask for LIVE, your password and a recent sign-in.",
						)}
					</p>
				</div>
			</div>
		);
	}
	return (
		<div className="flex items-start gap-3 rounded-lg border-2 border-sky-700 bg-sky-50 px-4 py-3 text-sky-950">
			<IconFlask className="mt-0.5 size-6 shrink-0" aria-hidden />
			<div>
				<p className="text-lg font-semibold">{tl("Mode test : aucun paiement réel", "Test Mode: No Real Payment")}</p>
				<p className="text-sm">
					{tl(
						"La clé du serveur est une clé de test. Passez à une clé live dans l’environnement pour encaisser.",
						"The server key is a test key. Switch to a live key in the environment to take payments.",
					)}
				</p>
			</div>
		</div>
	);
}

function YesNo({ value }: { value: boolean }) {
	return value ? (
		<Badge variant="secondary">{tl("Oui", "Yes")}</Badge>
	) : (
		<Badge variant="destructive">{tl("Non", "No")}</Badge>
	);
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<div className="grid grid-cols-[minmax(0,12rem)_1fr] gap-3 py-1.5 text-sm">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="min-w-0 break-words">{children}</dd>
		</div>
	);
}

function taxLabel(tax: Connection["tax"]): string {
	if (!tax.ok) return tl("Non lisible avec cette clé (optionnel)", "Not readable with this key (optional)");
	if (tax.value.status === "active") return tl("Actif", "Active");
	return tl(
		"Non configuré (les prix sont encaissés sans taxe calculée)",
		"Not set up (prices are charged without calculated tax)",
	);
}

function AccountDetails({ connection }: { connection: Connection }) {
	const { account, tax } = connection;
	if (!account.ok) {
		return (
			<p className="text-sm text-muted-foreground">
				{account.permission
					? tl(
							"Cette clé ne peut pas lire les informations du compte (nom, pays, capacités). Ce n’est pas nécessaire au fonctionnement ; le message de Stripe indique la permission à ajouter si vous voulez les voir ici :",
							"This key cannot read the account details (name, country, capabilities). They are not needed to operate; Stripe’s message names the permission to add if you want to see them here:",
						)
					: tl("Compte illisible :", "Account unreadable:")}{" "}
				{account.message}
			</p>
		);
	}
	const value = account.value;
	return (
		<dl>
			<Row label={tl("Compte", "Account")}>
				{value.name ?? "—"} <span className="text-muted-foreground">({value.id})</span>
			</Row>
			<Row label={tl("Pays", "Country")}>{value.country ?? "—"}</Row>
			<Row label={tl("Paiements activés", "Payments Enabled")}>
				<YesNo value={value.chargesEnabled} />
			</Row>
			<Row label={tl("Versements activés", "Payouts Enabled")}>
				<YesNo value={value.payoutsEnabled} />
			</Row>
			{value.requirementsDue > 0 ? (
				<Row label={tl("Informations demandées", "Information Due")}>
					{tl(
						`${value.requirementsDue} élément(s) à fournir dans le tableau de bord Stripe`,
						`${value.requirementsDue} item(s) to provide in the Stripe Dashboard`,
					)}
				</Row>
			) : null}
			<Row label="Stripe Tax">{taxLabel(tax)}</Row>
		</dl>
	);
}

export function ConnectionCard({ data }: { data: ConnectionData }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Connexion à Stripe", "Stripe Connection")}</CardTitle>
				<CardDescription>
					{tl(
						"La clé reste dans l’environnement du serveur (STRIPE_SECRET_KEY) : cette page ne permet ni de la saisir ni de l’afficher.",
						"The key stays in the server environment (STRIPE_SECRET_KEY): this page can neither take it nor show it.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-6">
				{data.configured ? (
					<>
						<dl>
							<Row label={tl("Clé", "Key")}>
								<span className="font-mono">…{data.connection.keyLast4}</span>{" "}
								{data.connection.keyKind === "restricted"
									? tl("(clé restreinte)", "(restricted key)")
									: tl("(clé secrète à accès complet)", "(full-access secret key)")}
							</Row>
							<Row label={tl("Version d’API", "API Version")}>{data.connection.apiVersion}</Row>
						</dl>
						<AccountDetails connection={data.connection} />
					</>
				) : (
					<p className="text-sm text-destructive">
						{tl(
							"STRIPE_SECRET_KEY est absente ou n’est pas une clé serveur (sk_… ou rk_…). Ajoutez-la à l’environnement puis redémarrez.",
							"STRIPE_SECRET_KEY is missing or is not a server key (sk_… or rk_…). Add it to the environment, then restart.",
						)}
					</p>
				)}
				{data.configured && data.connection.keyKind === "secret" ? (
					<p className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950">
						{tl(
							"Recommandé : remplacez cette clé à accès complet par une clé restreinte ayant seulement les permissions ci-dessous. Une clé volée ne pourrait alors rien faire d’autre.",
							"Recommended: replace this full-access key with a restricted key holding only the permissions below. A stolen key could then do nothing else.",
						)}
					</p>
				) : null}
				<PermissionsTable permissions={data.permissions} />
			</CardContent>
		</Card>
	);
}

function PermissionsTable({ permissions }: { permissions: ConnectionData["permissions"] }) {
	const useLabel = {
		runtime: tl("Paiements des clients", "Customer payments"),
		console: tl("Cette page et stripe-setup", "This page and stripe-setup"),
		optional: tl("Optionnel", "Optional"),
	};
	return (
		<div className="space-y-2">
			<h3 className="text-sm font-medium">
				{tl("Permissions minimales d’une clé restreinte", "Minimum Restricted Key Permissions")}
			</h3>
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>{tl("Ressource", "Resource")}</TableHead>
						<TableHead>{tl("Accès", "Access")}</TableHead>
						<TableHead>{tl("Utilisée pour", "Used For")}</TableHead>
						<TableHead>{tl("Pourquoi", "Why")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{permissions.map((permission) => (
						<TableRow key={permission.code}>
							<TableCell>
								{permission.resource} <span className="font-mono text-xs text-muted-foreground">{permission.code}</span>
							</TableCell>
							<TableCell>{permission.access}</TableCell>
							<TableCell>{useLabel[permission.use]}</TableCell>
							<TableCell className="text-sm text-muted-foreground">{localized(permission.why)}</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
			<p className="text-xs text-muted-foreground">
				{tl(
					"Toute autre ressource : Aucun. La lecture du compte (nom, pays) est facultative.",
					"Every other resource: None. Reading the account (name, country) is optional.",
				)}
			</p>
		</div>
	);
}
