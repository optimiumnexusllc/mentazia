/** "Installation": the collection key and every way to feed the "Live" tab. */

import { IconBrandGoogle, IconBrandWordpress, IconCode, IconFileText, IconKey, IconRefresh } from "@tabler/icons-react";
import { getLocale, tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import type { ReactNode } from "react";
import { useState } from "react";
import { CodeBlock, InlineCode } from "@/components/code-block";
import { CopyField } from "@/components/copy-button";
import { ownershipMessage } from "@/components/search-engines/labels";
import { SiteVerificationCard } from "@/components/search-engines/site-verification-card";
import { AdminOnlyNote, NoticeLine, useAction } from "@/components/search-engines/ui-parts";
import { WORDPRESS_PLUGIN_URL } from "@/components/site-audit/wordpress-card";
import {
	type AiTrafficSetup,
	connectGa4Fn,
	disconnectGa4Fn,
	revokeCollectKeyFn,
	rotateCollectKeyFn,
	syncGa4Fn,
} from "@/server/ai-traffic-fn";
import { CollectorsCard, WebhookCard } from "./collectors-card";

const KEY_PLACEHOLDER = "VOTRE_CLE";

function when(iso: string | null): string {
	if (!iso) return "—";
	return new Date(iso).toLocaleString(getLocale() === "en" ? "en-GB" : "fr-FR", {
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function ga4Message(code: string | null): string {
	const ownership = ownershipMessage(code);
	if (ownership)
		return code === "domain-mismatch"
			? tl(
					"Aucun flux web de cette propriété GA4 ne mesure le site vérifié de la marque (Administration → Flux de données → URL du site).",
					"No web stream of this GA4 property measures the brand’s verified site (Admin → Data streams → Website URL).",
				)
			: ownership;
	const messages: Record<string, () => string> = {
		"no-access": () =>
			tl(
				"Google refuse l’accès : ajoutez l’adresse ci-dessus en « Lecteur » de la propriété GA4, puis réessayez.",
				"Google refused access: add the address above as a “Viewer” of the GA4 property, then try again.",
			),
		token: () =>
			tl(
				"Le compte de service Google de ce serveur est mal configuré. Prévenez l’administrateur.",
				"This server’s Google service account is misconfigured. Tell the administrator.",
			),
		"not-configured": () => tl("La connexion Google n’est pas configurée.", "The Google connection is not set up."),
		"no-property": () => tl("Indiquez d’abord l’ID de la propriété.", "Enter the property ID first."),
	};
	return (
		(code && messages[code]?.()) ??
		tl("Google n’a pas répondu. Réessayez plus tard.", "Google did not answer. Try again later.")
	);
}

function Step({
	icon,
	title,
	description,
	children,
}: {
	icon: ReactNode;
	title: string;
	description: string;
	children: ReactNode;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					{icon}
					{title}
				</CardTitle>
				<CardDescription className="max-w-3xl">{description}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">{children}</CardContent>
		</Card>
	);
}

function KeyCard({
	brandId,
	setup,
	onChanged,
}: {
	brandId: string;
	setup: AiTrafficSetup;
	onChanged: () => Promise<void>;
}) {
	const [fresh, setFresh] = useState<string | null>(null);
	const { busy, notice, act } = useAction(onChanged, () => "");
	const rotate = () =>
		act(async () => {
			const result = await rotateCollectKeyFn({ data: { brandId } });
			setFresh(result.key);
			return result;
		});
	return (
		<Step
			icon={<IconKey className="size-5" aria-hidden />}
			title={tl("Clé de collecte", "Collection Key")}
			description={tl(
				"Elle authentifie l’extension WordPress et l’envoi de journaux. Gardez-la secrète, comme un mot de passe : Mentazia n’en conserve qu’une empreinte et ne peut pas vous la réafficher.",
				"It authenticates the WordPress plugin and log uploads. Keep it secret, like a password: Mentazia only keeps a fingerprint and can’t show it again.",
			)}
		>
			{fresh ? (
				<div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
					<p className="font-medium">
						{tl(
							"Copiez votre clé maintenant : elle ne sera plus affichée.",
							"Copy your key now: it won’t be shown again.",
						)}
					</p>
					<CopyField value={fresh} label={tl("Clé de collecte", "Collection key")} className="sm:max-w-xl" />
				</div>
			) : (
				<p>
					{setup.keyHint ? (
						<>
							{tl("Clé active : ", "Active key: ")}
							<InlineCode>{setup.keyHint}</InlineCode> · {tl("créée le ", "created ")}
							{when(setup.keyCreatedAt)}
						</>
					) : (
						tl("Aucune clé pour l’instant.", "No key yet.")
					)}
				</p>
			)}
			{!setup.canManage ? (
				<AdminOnlyNote />
			) : (
				<div className="flex flex-wrap gap-2">
					<Button disabled={busy} onClick={rotate}>
						<IconRefresh aria-hidden />
						{setup.keyHint ? tl("Régénérer la clé", "Regenerate Key") : tl("Créer une clé", "Create Key")}
					</Button>
					{setup.keyHint && (
						<Button
							variant="outline"
							disabled={busy}
							onClick={() => {
								setFresh(null);
								act(() => revokeCollectKeyFn({ data: { brandId } }));
							}}
						>
							{tl("Révoquer", "Revoke")}
						</Button>
					)}
				</div>
			)}
			{setup.keyHint && (
				<p className="text-xs text-muted-foreground">
					{tl(
						"Régénérer ou révoquer coupe aussitôt l’ancienne clé et change l’identifiant du script : mettez à jour vos installations.",
						"Regenerating or revoking cuts off the old key at once and changes the script’s id: update your installations.",
					)}
				</p>
			)}
			<p className="text-xs text-muted-foreground">
				{tl("Dernière donnée reçue : ", "Last data received: ")}
				{when(setup.lastEventAt)}
			</p>
			{notice && !notice.ok && <NoticeLine notice={notice} />}
		</Step>
	);
}

function Ga4Card({
	brandId,
	setup,
	onChanged,
}: {
	brandId: string;
	setup: AiTrafficSetup;
	onChanged: () => Promise<void>;
}) {
	const ga4 = setup.ga4;
	const [property, setProperty] = useState(ga4.property ?? "");
	const { busy, notice, act } = useAction(onChanged, ga4Message);
	return (
		<Step
			icon={<IconBrandGoogle className="size-5" aria-hidden />}
			title={tl("Google Analytics 4 (facultatif)", "Google Analytics 4 (Optional)")}
			description={tl(
				"Ajoute les sessions, événements clés et revenus que GA4 attribue à ChatGPT, Perplexity, Gemini… Lecture seule, actualisée chaque nuit.",
				"Adds the sessions, key events and revenue GA4 attributes to ChatGPT, Perplexity, Gemini… Read-only, refreshed nightly.",
			)}
		>
			{!ga4.serviceAccount ? (
				<p className="rounded-lg bg-muted/60 p-3 text-muted-foreground">
					{tl(
						"Disponible dès que l’administrateur de Mentazia aura configuré le compte de service Google (GOOGLE_SERVICE_ACCOUNT_JSON).",
						"Available once Mentazia’s administrator has set up the Google service account (GOOGLE_SERVICE_ACCOUNT_JSON).",
					)}
				</p>
			) : !setup.canManage ? (
				<AdminOnlyNote>
					{ga4.property
						? tl(`Propriété reliée : ${ga4.property}.`, `Linked property: ${ga4.property}.`)
						: tl("Aucune propriété reliée.", "No property linked.")}
				</AdminOnlyNote>
			) : (
				<ol className="list-decimal space-y-3 pl-5">
					<li>
						{tl(
							"Vérifiez votre site (carte ci-dessus), puis dans GA4 : Administration → Gestion des accès à la propriété → « + » → Ajouter des utilisateurs. Collez cette adresse avec le rôle « Lecteur » et décochez la notification par e-mail :",
							"Verify your site (card above), then in GA4: Admin → Property access management → “+” → Add users. Paste this address with the “Viewer” role and untick the email notification:",
						)}
						<CopyField
							value={ga4.serviceAccount}
							label={tl("Adresse à ajouter", "Address to add")}
							className="mt-2 sm:max-w-lg"
						/>
					</li>
					<li className="space-y-2">
						<Label htmlFor="ga4-property">
							{tl(
								"Puis l’ID de la propriété (Administration → Paramètres de la propriété), par exemple 123456789 :",
								"Then the property ID (Admin → Property settings), for example 123456789:",
							)}
						</Label>
						<div className="flex flex-col gap-2 sm:flex-row">
							<Input
								id="ga4-property"
								inputMode="numeric"
								className="sm:max-w-xs"
								placeholder="123456789"
								value={property}
								onChange={(event) => setProperty(event.target.value)}
							/>
							<Button
								disabled={busy || property.trim() === ""}
								onClick={() => act(() => connectGa4Fn({ data: { brandId, property } }))}
							>
								{ga4.property ? tl("Mettre à jour", "Update") : tl("Connecter", "Connect")}
							</Button>
							{ga4.property && (
								<>
									<Button variant="outline" disabled={busy} onClick={() => act(() => syncGa4Fn({ data: { brandId } }))}>
										{tl("Synchroniser", "Sync")}
									</Button>
									<Button
										variant="ghost"
										disabled={busy}
										onClick={() => {
											setProperty("");
											act(() => disconnectGa4Fn({ data: { brandId } }));
										}}
									>
										{tl("Déconnecter", "Disconnect")}
									</Button>
								</>
							)}
						</div>
					</li>
				</ol>
			)}
			{ga4.property && ga4.status && (
				<p role="status" className={ga4.status === "ok" ? "text-emerald-700" : "text-destructive"}>
					{ga4.status === "ok"
						? tl(
								`Connecté. Dernière synchronisation : ${when(ga4.checkedAt)}.`,
								`Connected. Last sync: ${when(ga4.checkedAt)}.`,
							)
						: ga4Message(ga4.error)}
				</p>
			)}
			<NoticeLine notice={notice} />
		</Step>
	);
}

export function SetupTab({
	brandId,
	setup,
	onChanged,
}: {
	brandId: string;
	setup: AiTrafficSetup;
	onChanged: () => Promise<void>;
}) {
	const origin = typeof window === "undefined" ? "https://app.mentazia.com" : window.location.origin;
	const endpoint = `${origin}/api/collect/v1`;
	const scriptTag = `<script defer src="${origin}/t.js" data-site="${setup.siteId}"></script>`;
	const conversion = `<script>
  window.mentazia = window.mentazia || function () { (mentazia.q = mentazia.q || []).push(arguments); };
  mentazia("conversion", { name: "achat", value: 49.9, currency: "EUR", id: "COMMANDE-123" });
</script>`;
	const curl = `curl -X POST ${endpoint}/logs \\
  -H "Authorization: Bearer ${KEY_PLACEHOLDER}" \\
  -H "Content-Type: text/plain" \\
  --data-binary @/var/log/nginx/access.log`;
	const cron = `# ${tl("Chaque nuit à 4 h 10 : le journal de la veille, compressé (8 Mo au plus une fois décompressé)", "Every night at 4:10: yesterday’s log, gzipped (8 MB at most once unzipped)")}
10 4 * * * gzip -c /var/log/nginx/access.log.1 | curl -sS -X POST ${endpoint}/logs -H "Authorization: Bearer ${KEY_PLACEHOLDER}" -H "Content-Encoding: gzip" -H "Content-Type: text/plain" --data-binary @-`;
	return (
		<div className="space-y-6">
			<KeyCard brandId={brandId} setup={setup} onChanged={onChanged} />
			<Step
				icon={<IconBrandWordpress className="size-5" aria-hidden />}
				title={tl("Site WordPress", "WordPress Site")}
				description={tl(
					"L’extension Mentazia GEO (1.3.0 ou plus) repère côté serveur les robots et agents IA (avec leur signature quand ils en ont une) et les visites venues des IA, puis les envoie par lots, sans ralentir vos pages ni poser de cookie.",
					"The Mentazia GEO plugin (1.3.0 or later) spots AI crawlers and agents on the server (with their signature when they have one) and visits from AI, then sends them in batches, without slowing your pages or setting a cookie.",
				)}
			>
				<ol className="list-decimal space-y-2 pl-5">
					<li>
						<a className="underline underline-offset-4" href={WORDPRESS_PLUGIN_URL} download>
							{tl("Téléchargez l’extension", "Download the plugin")}
						</a>
						{tl(
							" puis installez-la (Extensions → Ajouter → Téléverser).",
							" then install it (Plugins → Add New → Upload).",
						)}
					</li>
					<li>
						{tl(
							"Réglages → Mentazia GEO → « Trafic IA » : cochez l’envoi, collez votre clé de collecte et enregistrez.",
							"Settings → Mentazia GEO → “AI traffic”: tick the option, paste your collection key and save.",
						)}
					</li>
				</ol>
			</Step>
			<Step
				icon={<IconCode className="size-5" aria-hidden />}
				title={tl("Autres sites : le script", "Other Sites: the Script")}
				description={tl(
					"Moins de 3 Ko, sans cookie. Il ne fait rien pour les visiteurs qui ne viennent pas d’une IA, ni pour ceux qui refusent le suivi (Do Not Track, GPC). Il ne voit pas les robots : pour eux, utilisez l’envoi de journaux.",
					"Under 3 KB, no cookie. It does nothing for visitors who don’t come from an AI, nor for those who opt out (Do Not Track, GPC). It can’t see crawlers: use the log upload for them.",
				)}
			>
				<p>{tl("Dans le <head> de toutes vos pages :", "In the <head> of every page:")}</p>
				<CodeBlock code={scriptTag} />
				<p>
					{tl(
						"Puis, sur la page de confirmation (commande, inscription, demande de devis…), déclarez la conversion. « id » évite de compter deux fois la même commande :",
						"Then, on the confirmation page (order, sign-up, quote request…), report the conversion. “id” keeps the same order from counting twice:",
					)}
				</p>
				<CodeBlock code={conversion} />
			</Step>
			<Step
				icon={<IconFileText className="size-5" aria-hidden />}
				title={tl("Envoi de journaux (Nginx, Apache, Cloudflare)", "Log Upload (Nginx, Apache, Cloudflare)")}
				description={tl(
					"Envoyez vos journaux d’accès bruts : Mentazia garde uniquement les lignes des robots IA et des visites venues des IA, vérifie l’adresse IP des robots puis l’oublie. Les lignes de plus de 30 jours sont ignorées ; renvoyer un fichier ne compte rien deux fois.",
					"Send your raw access logs: Mentazia keeps only AI crawler lines and visits from AI, checks crawler IP addresses then forgets them. Lines older than 30 days are skipped; sending a file again counts nothing twice.",
				)}
			>
				<p>
					{tl("Remplacez ", "Replace ")}
					<InlineCode>{KEY_PLACEHOLDER}</InlineCode>
					{tl(" par votre clé de collecte. Un envoi :", " with your collection key. One upload:")}
				</p>
				<CodeBlock code={curl} />
				<p>{tl("Ou chaque nuit, avec cron :", "Or every night, with cron:")}</p>
				<CodeBlock code={cron} />
				<p className="text-xs text-muted-foreground">
					{tl(
						"Formats reconnus : « combined » de Nginx et Apache, JSON de Caddy et de Cloudflare Logpush. Point d’entrée pour vos propres outils : ",
						"Recognized formats: Nginx and Apache “combined”, Caddy and Cloudflare Logpush JSON. Endpoint for your own tools: ",
					)}
					<InlineCode>POST {endpoint}/events</InlineCode>
				</p>
			</Step>
			<CollectorsCard endpoint={endpoint} keyPlaceholder={KEY_PLACEHOLDER} />
			<SiteVerificationCard brandId={brandId} onVerified={onChanged} />
			<Ga4Card brandId={brandId} setup={setup} onChanged={onChanged} />
			<WebhookCard brandId={brandId} setup={setup} onChanged={onChanged} />
		</div>
	);
}
