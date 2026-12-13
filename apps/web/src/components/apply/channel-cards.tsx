/**
 * The two ways Mentazia can put changes on a site by itself: the WordPress
 * extension (connection code, version, what it detected) and the files
 * Mentazia hosts for any other site, with an honest word on what a script can do.
 */

import { IconBrandWordpress, IconCloudUpload, IconDownload, IconPlugConnected } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { useState } from "react";
import { CodeBlock } from "@/components/code-block";
import { CopyField } from "@/components/copy-button";
import { WORDPRESS_PLUGIN_URL } from "@/components/site-audit/wordpress-card";
import {
	type ApplyChannelsView,
	checkWordPressFn,
	createWordPressPairingFn,
	forgetWordPressFn,
} from "@/server/apply-fn";
import { formatWhen, wordPressStateLabel } from "./labels";

function Capability({ label, on }: { label: string; on: boolean }) {
	return (
		<li className="flex justify-between gap-4 border-b py-1.5 text-sm last:border-0">
			<span>{label}</span>
			<span className={on ? "font-medium" : "text-muted-foreground"}>{on ? tl("Oui", "Yes") : tl("Non", "No")}</span>
		</li>
	);
}

export function WordPressChannelCard({ brandId, channels }: { brandId: string; channels: ApplyChannelsView }) {
	const queryClient = useQueryClient();
	const [code, setCode] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const wp = channels.wordpress;
	const capabilities = wp.capabilities;

	const act = async (work: () => Promise<string | null>) => {
		setBusy(true);
		setMessage(null);
		try {
			const text = await work();
			if (text) setMessage({ ok: true, text });
		} catch (failure) {
			setMessage({ ok: false, text: failure instanceof Error ? failure.message : String(failure) });
		} finally {
			setBusy(false);
			await queryClient.invalidateQueries({ queryKey: ["apply-channels", brandId] });
		}
	};

	const createCode = () =>
		act(async () => {
			if (
				wp.codeHint &&
				!window.confirm(
					tl(
						"Un nouveau code remplace l’ancien, qui cessera de fonctionner. Continuer ?",
						"A new code replaces the old one, which will stop working. Continue?",
					),
				)
			) {
				return null;
			}
			setCode((await createWordPressPairingFn({ data: { brandId } })).code);
			return null;
		});
	const test = () =>
		act(async () => {
			await checkWordPressFn({ data: { brandId } });
			setCode(null);
			return tl("Connexion réussie.", "Connection works.");
		});
	const forget = () =>
		act(async () => {
			if (
				!window.confirm(
					tl(
						"Déconnecter l’extension ? Les modifications déjà appliquées restent sur le site.",
						"Disconnect the plugin? Changes already applied stay on the site.",
					),
				)
			) {
				return null;
			}
			await forgetWordPressFn({ data: { brandId } });
			setCode(null);
			return tl("Extension déconnectée.", "Plugin disconnected.");
		});

	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconBrandWordpress className="size-5" aria-hidden />
					{tl("WordPress", "WordPress")}
				</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Avec l’extension Mentazia GEO (version 1.3.0 ou plus), les modifications que vous approuvez s’appliquent d’un clic et s’annulent de même. Les contenus restent en brouillon tant que le site n’autorise pas la publication.",
						"With the Mentazia GEO plugin (version 1.3.0 or later), the changes you approve apply in one click and undo the same way. Content stays a draft unless the site allows publishing.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<p role="status" className="text-sm font-medium">
					{wordPressStateLabel(wp.state)}
					{wp.state === "error" && wp.lastError ? ` (${wp.lastError})` : ""}
				</p>
				{capabilities && (
					<ul className="max-w-md">
						<li className="flex justify-between gap-4 border-b py-1.5 text-sm">
							<span>{tl("Version de l’extension", "Plugin version")}</span>
							<span className="font-medium">{capabilities.pluginVersion || "—"}</span>
						</li>
						<Capability label={tl("Accepte les modifications", "Accepts changes")} on={capabilities.applyEnabled} />
						<Capability
							label={tl("Publication directe autorisée", "Direct publishing allowed")}
							on={capabilities.publishAllowed}
						/>
						<Capability label="Yoast SEO" on={capabilities.yoast} />
						<Capability label="Rank Math" on={capabilities.rankMath} />
						<Capability label="WooCommerce" on={capabilities.woocommerce} />
						<li className="pt-1.5 text-xs text-muted-foreground">
							{tl("Dernier contact : ", "Last contact: ")}
							{formatWhen(wp.checkedAt)}
						</li>
					</ul>
				)}
				{code && (
					<div className="space-y-2 rounded-md border p-3">
						<p className="text-sm">
							{tl(
								"Collez ce code dans WordPress → Réglages → Mentazia GEO → « Code de connexion », cochez « Accepter les modifications de Mentazia », enregistrez, puis testez la connexion. Il ne sera plus affiché.",
								"Paste this code into WordPress → Settings → Mentazia GEO → “Connection code”, tick “Accept changes from Mentazia”, save, then test the connection. It will not be shown again.",
							)}
						</p>
						<CopyField value={code} label={tl("Code de connexion", "Connection code")} className="sm:max-w-xl" />
					</div>
				)}
				{!channels.canManage ? (
					<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
						{tl(
							"Seul un administrateur de l’organisation peut connecter l’extension.",
							"Only an organization admin can connect the plugin.",
						)}
					</p>
				) : (
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" render={<a href={WORDPRESS_PLUGIN_URL} download />} nativeButton={false}>
							<IconDownload aria-hidden />
							{tl("Télécharger l’extension", "Download the Plugin")}
						</Button>
						<Button
							variant={wp.codeHint ? "outline" : "default"}
							disabled={busy || !channels.verified}
							onClick={createCode}
						>
							{wp.codeHint
								? tl("Créer un nouveau code", "Create a New Code")
								: tl("Créer un code de connexion", "Create a Connection Code")}
						</Button>
						{wp.codeHint && (
							<>
								<Button disabled={busy} onClick={test}>
									<IconPlugConnected aria-hidden />
									{tl("Tester la connexion", "Test the Connection")}
								</Button>
								<Button variant="ghost" disabled={busy} onClick={forget}>
									{tl("Déconnecter", "Disconnect")}
								</Button>
							</>
						)}
					</div>
				)}
				{message && (
					<p role="status" className={message.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
						{message.text}
					</p>
				)}
			</CardContent>
		</Card>
	);
}

export function HostedChannelCard({ channels }: { channels: ApplyChannelsView }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconCloudUpload className="size-5" aria-hidden />
					{tl(
						"Autres sites (Wix, Shopify, Webflow, Squarespace, sur mesure)",
						"Other Sites (Wix, Shopify, Webflow, Squarespace, Custom)",
					)}
				</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Le plus sûr reste de coller les blocs statiques que propose chaque recommandation (« À la main ») : tous les robots les lisent. Mentazia peut aussi héberger vos fichiers à une adresse fixe.",
						"Pasting the static blocks each recommendation offers (“By hand”) stays the safest: every crawler reads them. Mentazia can also host your files at a fixed address.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				<div className="space-y-2">
					<p className="text-sm font-medium">
						{tl(
							"Données structurées par script, une ligne pour tout le site",
							"Structured data by script, one line for the whole site",
						)}
					</p>
					<CodeBlock code={channels.hosted.snippet} />
					<p className="max-w-prose text-sm text-muted-foreground">
						{tl(
							"À coller dans le <head> de toutes les pages. Google exécute ce script et lit les données ; la plupart des robots des IA (ChatGPT, Claude, Perplexity) ne l’exécutent pas et ne les verront pas. Utilisez-le en complément, ou quand coller le bloc statique est impossible.",
							"Paste it into the <head> of every page. Google runs this script and reads the data; most AI crawlers (ChatGPT, Claude, Perplexity) do not run it and will not see it. Use it as a complement, or when pasting the static block is not possible.",
						)}
					</p>
				</div>
				<div className="space-y-2">
					<p className="text-sm font-medium">{tl("llms.txt hébergé", "Hosted llms.txt")}</p>
					<CopyField
						value={channels.hosted.llmsUrl}
						label={tl("Adresse du llms.txt hébergé", "Hosted llms.txt address")}
						className="sm:max-w-2xl"
					/>
					<p className="max-w-prose text-sm text-muted-foreground">
						{tl(
							"Ajoutez une redirection 301 de /llms.txt de votre site vers cette adresse : chaque recommandation llms.txt donne la règle pour Apache, Nginx, Netlify, Vercel et les créateurs de sites.",
							"Add a 301 redirect from your site’s /llms.txt to this address: each llms.txt recommendation gives the rule for Apache, Nginx, Netlify, Vercel and site builders.",
						)}
					</p>
				</div>
			</CardContent>
		</Card>
	);
}
