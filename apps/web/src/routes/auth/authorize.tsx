/**
 * Only `POST /api/auth/oauth2/consent` turns the signed request into a code, and
 * only a click sends it — so loading this URL on someone's behalf reaches the
 * consent screen, which is where they say no.
 */

import { createFileRoute } from "@tanstack/react-router";
import { MCP_WRITE_SCOPE } from "@workspace/config/constants";
import { tl } from "@workspace/i18n";
import { authClient } from "@workspace/lib/auth/client";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Checkbox } from "@workspace/ui/components/checkbox";
import { Label } from "@workspace/ui/components/label";
import { useState } from "react";
import FullPageCard from "@/components/full-page-card";
import { acceptedScope } from "@/lib/mcp/consent-scope";
import { buildTitle, getAppName } from "@/lib/route-head";
import { getMcpClientFn } from "@/server/mcp-clients";
import { getViewerFn } from "@/server/viewer";

/** A passthrough: the plugin signs the whole query, so dropping a parameter this
 * page never heard of would invalidate the signature. */
interface AuthorizeSearch {
	client_id?: string;
	scope?: string;
}

export const Route = createFileRoute("/auth/authorize")({
	validateSearch: (search: Record<string, unknown>): AuthorizeSearch => search,
	// The plugin sends a signed-out browser to the sign-in page, so arriving here
	// without a session means it lapsed and the request is stale.
	beforeLoad: async () => ({ viewer: await getViewerFn() }),
	loaderDeps: ({ search }) => ({ clientId: search.client_id }),
	loader: async ({ context, deps }) => {
		if (!context.viewer || !deps.clientId) return { client: null };
		return { client: await getMcpClientFn({ data: { clientId: deps.clientId } }) };
	},
	head: ({ match }) => ({ meta: [{ title: buildTitle("Autorisation", { appName: getAppName(match) }) }] }),
	component: AuthorizePage,
});

function AuthorizePage() {
	const search = Route.useSearch();
	const { viewer } = Route.useRouteContext();
	const { client } = Route.useLoaderData();
	const [connecting, setConnecting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [allowWrite, setAllowWrite] = useState(false);

	const label = client?.name?.trim() || "Un client MCP";
	const requestedScopes =
		typeof search.scope === "string" ? search.scope.split(" ").filter(Boolean) : (client?.registeredScopes ?? []);
	const asksToWrite = requestedScopes.includes(MCP_WRITE_SCOPE);

	async function respond(accept: boolean) {
		setConnecting(true);
		setError(null);
		const scope = accept ? acceptedScope(requestedScopes, allowWrite) : undefined;
		const { data, error: failure } = await authClient.oauth2.consent({ accept, ...(scope !== undefined && { scope }) });
		if (!data?.redirect || !data.url) {
			setError(failure?.message || "Le serveur d’autorisation a refusé la demande.");
			setConnecting(false);
			return;
		}
		window.location.href = data.url;
	}

	if (!viewer) {
		return (
			<FullPageCard title="Vous êtes déconnecté" subtitle="Relancez la connexion depuis votre client MCP.">
				<Alert variant="destructive">
					<AlertDescription>
						Cette demande concerne une session terminée ; se reconnecter ne la réactivera pas.
					</AlertDescription>
				</Alert>
			</FullPageCard>
		);
	}

	if (!search.client_id) {
		return (
			<FullPageCard title="Rien à autoriser" subtitle="Lancez la connexion depuis votre client MCP.">
				<Alert variant="destructive">
					<AlertDescription>Ce lien ne précise pas le client à autoriser.</AlertDescription>
				</Alert>
			</FullPageCard>
		);
	}

	if (!client) {
		return (
			<FullPageCard title="Se connecter à Mentazia" subtitle="Ce client n’est pas enregistré sur cette plateforme.">
				<Alert variant="destructive">
					<AlertDescription>
						Continuer ne fonctionnera pas : relancez la connexion depuis votre client MCP.
					</AlertDescription>
				</Alert>
			</FullPageCard>
		);
	}

	return (
		<FullPageCard
			title="Se connecter à Mentazia"
			subtitle={
				asksToWrite
					? tl(
							`${label} demande à lire et gérer vos données Mentazia.`,
							`${label} is asking to read and manage your Mentazia data.`,
						)
					: tl(`${label} demande à lire vos données Mentazia.`, `${label} is asking to read your Mentazia data.`)
			}
		>
			<div className="w-full space-y-4">
				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}
				<dl className="rounded-lg border bg-muted/40 p-4 text-sm space-y-2">
					<div className="flex flex-wrap items-baseline gap-x-2">
						<dt className="text-muted-foreground">Client</dt>
						<dd className="font-medium break-all">{label}</dd>
					</div>
					<div className="flex flex-wrap items-baseline gap-x-2">
						<dt className="text-muted-foreground">Identité</dt>
						{client.publisherHost ? (
							<dd className="font-mono text-xs break-all">{client.publisherHost}</dd>
						) : (
							<dd>Non vérifié : il s’est présenté comme</dd>
						)}
					</div>
					{client.redirectHosts.length ? (
						<div className="flex flex-wrap items-baseline gap-x-2">
							<dt className="text-muted-foreground">Vous renvoie vers</dt>
							<dd className="font-mono text-xs break-all">{client.redirectHosts.join(", ")}</dd>
						</div>
					) : null}
				</dl>
				{client.loopbackOnly && (
					<Alert>
						<AlertDescription>
							Ce client tourne sur votre ordinateur : Mentazia ne peut pas savoir quel programme fait la demande.
							Continuez seulement si vous venez de la lancer depuis un client de confiance.
						</AlertDescription>
					</Alert>
				)}
				<p className="text-sm text-muted-foreground">
					{client.publisherHost
						? tl(
								`Son nom et son adresse de retour proviennent d’un document publié à l’adresse ${client.publisherHost}. `,
								`Its name and callback address come from a document it publishes at ${client.publisherHost}. `,
							)
						: null}
					Il agira en votre nom dans vos espaces de travail. Révoquez-le en vous déconnectant du client ou en retirant
					son accès depuis votre compte.
				</p>
				{asksToWrite ? (
					<div className="flex items-start gap-3 rounded-lg border p-4">
						<Checkbox
							id="allow-write"
							checked={allowWrite}
							onCheckedChange={(checked) => setAllowWrite(checked === true)}
						/>
						<div className="space-y-1">
							<Label htmlFor="allow-write">{tl("Autoriser aussi les modifications", "Also Allow Changes")}</Label>
							<p className="text-sm text-muted-foreground">
								{tl(
									"Sans cette case, le client peut seulement lire : il ne peut ni créer ni modifier de prompts, ni consommer votre quota.",
									"Without this box the client can only read: it can’t create or change prompts, nor spend your quota.",
								)}
							</p>
						</div>
					</div>
				) : null}
				<div className="flex gap-2">
					<Button className="flex-1" onClick={() => respond(true)} disabled={connecting}>
						{connecting ? "Connexion…" : `Allow ${label}`}
					</Button>
					<Button className="flex-1" variant="outline" onClick={() => respond(false)} disabled={connecting}>
						Refuser
					</Button>
				</div>
			</div>
		</FullPageCard>
	);
}
