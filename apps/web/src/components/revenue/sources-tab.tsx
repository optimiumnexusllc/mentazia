/** "Connections": the state of each revenue source and how to connect it, step by step. */

import {
	IconBrandGoogle,
	IconBrandWordpress,
	IconCircleCheck,
	IconCircleDashed,
	IconShoppingBag,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import type { RevenueView } from "@workspace/lib/revenue/view";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import type { ReactNode } from "react";
import { useState } from "react";
import { CodeBlock, InlineCode } from "@/components/code-block";
import { CopyField } from "@/components/copy-button";
import { AdminOnlyNote, NoticeLine, useAction } from "@/components/search-engines/ui-parts";
import { WORDPRESS_PLUGIN_URL } from "@/components/site-audit/wordpress-card";
import { type RevenueSetup, saveShopifySecretFn, syncGa4RevenueFn } from "@/server/revenue-fn";
import { when } from "./format";

function SourceState({ connected, label, detail }: { connected: boolean; label: string; detail: string }) {
	return (
		<li className="flex items-start gap-3 rounded-lg border p-3">
			{connected ? (
				<IconCircleCheck className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden />
			) : (
				<IconCircleDashed className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
			)}
			<div>
				<p className="font-medium">
					{label}{" "}
					<Badge variant={connected ? "default" : "outline"}>
						{connected ? tl("Connectée", "Connected") : tl("Non connectée", "Not Connected")}
					</Badge>
				</p>
				<p className="text-sm text-muted-foreground">{detail}</p>
			</div>
		</li>
	);
}

function shopifyError(code: string | null): string | null {
	if (code === "signature") {
		return tl(
			"Dernière livraison refusée : signature invalide. Vérifiez la clé de signature collée ici.",
			"Last delivery refused: invalid signature. Check the signing key pasted here.",
		);
	}
	return null;
}

export function SourcesStatus({ view }: { view: RevenueView }) {
	const { shopify, woocommerce, ga4 } = view.sources;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("État des sources", "Source Status")}</CardTitle>
				<CardDescription>
					{tl(
						"Une commande vue par plusieurs sources n’est comptée qu’une fois ; la boutique passe avant GA4.",
						"An order seen by several sources counts once; the store comes before GA4.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<ul className="grid gap-3 md:grid-cols-3">
					<SourceState
						connected={Boolean(shopify.lastAt)}
						label="Shopify"
						detail={
							shopifyError(shopify.error) ??
							tl(
								`Dernière commande reçue : ${when(shopify.lastAt)}${shopify.shop ? ` (${shopify.shop})` : ""}`,
								`Last order received: ${when(shopify.lastAt)}${shopify.shop ? ` (${shopify.shop})` : ""}`,
							)
						}
					/>
					<SourceState
						connected={Boolean(woocommerce.lastAt)}
						label="WooCommerce"
						detail={tl(
							`Dernière commande reçue : ${when(woocommerce.lastAt)}`,
							`Last order received: ${when(woocommerce.lastAt)}`,
						)}
					/>
					<SourceState
						connected={ga4.status === "ok"}
						label="Google Analytics 4"
						detail={
							ga4.property
								? tl(
										`Propriété ${ga4.property}, dernière synchronisation : ${when(ga4.lastAt)}${ga4.error ? ` (erreur : ${ga4.error})` : ""}`,
										`Property ${ga4.property}, last sync: ${when(ga4.lastAt)}${ga4.error ? ` (error: ${ga4.error})` : ""}`,
									)
								: tl("Aucune propriété reliée.", "No property linked.")
						}
					/>
				</ul>
			</CardContent>
		</Card>
	);
}

function Step({ n, children }: { n: number; children: ReactNode }) {
	return (
		<li className="flex gap-3">
			<span
				className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold"
				aria-hidden
			>
				{n}
			</span>
			<div className="space-y-2 text-sm">{children}</div>
		</li>
	);
}

function ShopifySecretForm({ brandId, setup, view, onChanged }: Props) {
	const [secret, setSecret] = useState("");
	const { busy, notice, act } = useAction(onChanged, () => "");
	if (!setup.canManage) return <AdminOnlyNote />;
	const configured = view.sources.shopify.configured;
	return (
		<form
			className="space-y-2"
			onSubmit={async (event) => {
				event.preventDefault();
				await act(() => saveShopifySecretFn({ data: { brandId, secret: secret.trim() } }));
				setSecret("");
			}}
		>
			<Label htmlFor="shopify-secret">{tl("Clé de signature des webhooks", "Webhook Signing Key")}</Label>
			<Input
				id="shopify-secret"
				type="password"
				autoComplete="off"
				value={secret}
				onChange={(event) => setSecret(event.target.value)}
				placeholder={
					configured
						? tl(
								`Enregistrée (${view.sources.shopify.secretHint ?? "…"})`,
								`Saved (${view.sources.shopify.secretHint ?? "…"})`,
							)
						: ""
				}
				className="font-mono"
			/>
			<p className="text-xs text-muted-foreground">
				{configured
					? tl(
							"Remplacer la clé crée aussi une nouvelle adresse de webhook ; l’ancienne reste acceptée 72 heures, le temps de la mettre à jour dans Shopify.",
							"Replacing the key also creates a new webhook address; the old one is still accepted for 72 hours, while you update it in Shopify.",
						)
					: tl(
							"La première clé enregistrée ne change pas l’adresse du webhook.",
							"Saving the first key does not change the webhook address.",
						)}
			</p>
			<div className="flex flex-wrap gap-2">
				<Button type="submit" disabled={busy || secret.trim() === ""}>
					{tl("Enregistrer la clé", "Save Key")}
				</Button>
				{configured && (
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						onClick={() => act(() => saveShopifySecretFn({ data: { brandId, secret: null } }))}
					>
						{tl("Déconnecter Shopify", "Disconnect Shopify")}
					</Button>
				)}
			</div>
			<NoticeLine notice={notice} />
		</form>
	);
}

interface Props {
	brandId: string;
	setup: RevenueSetup;
	view: RevenueView;
	onChanged: () => Promise<void>;
}

function WebhookAddress({ setup }: { setup: RevenueSetup }) {
	if (!setup.webhookUrl) {
		return (
			<p className="text-sm">
				<span className="font-mono break-all">{setup.webhookHint}</span>{" "}
				<span className="text-muted-foreground">
					{tl(
						"(adresse complète visible des administrateurs de l’organisation)",
						"(full address visible to the organization’s administrators)",
					)}
				</span>
			</p>
		);
	}
	return (
		<>
			<CopyField value={setup.webhookUrl} label={tl("Adresse du webhook", "Webhook address")} />
			{setup.previousAddressUntil && (
				<p className="text-xs text-muted-foreground">
					{tl(
						`L’adresse précédente reste acceptée jusqu’au ${when(setup.previousAddressUntil)} : remplacez-la dans Shopify d’ici là.`,
						`The previous address is still accepted until ${when(setup.previousAddressUntil)}: replace it in Shopify before then.`,
					)}
				</p>
			)}
		</>
	);
}

function ShopifyCard(props: Props) {
	const { setup } = props;
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconShoppingBag className="size-5" aria-hidden />
					{tl("Shopify : webhook de commandes", "Shopify: Order Webhook")}
				</CardTitle>
				<CardDescription>
					{tl(
						"Shopify envoie chaque commande à Mentazia, signée avec la clé de votre boutique. Rien d’autre à installer. Aucune donnée client n’est gardée : montant, devise, date, statut, assistant IA et page d’arrivée seulement.",
						"Shopify sends each order to Mentazia, signed with your store’s key. Nothing else to install. No customer data is kept: amount, currency, date, status, AI assistant and landing page only.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<ol className="space-y-4">
					<Step n={1}>
						<p>
							{tl("Dans l’administration Shopify : ", "In Shopify admin: ")}
							<strong>{tl("Paramètres → Notifications → Webhooks", "Settings → Notifications → Webhooks")}</strong>
							{tl(", puis « Créer un webhook ».", ", then “Create webhook”.")}
						</p>
					</Step>
					<Step n={2}>
						<p>
							{tl(
								"Créez trois webhooks au format JSON, avec la dernière version d’API, vers cette adresse :",
								"Create three webhooks in JSON format, with the latest API version, to this address:",
							)}
						</p>
						<WebhookAddress setup={setup} />
						<ul className="list-disc pl-5">
							<li>{tl("Création de commande", "Order creation")}</li>
							<li>{tl("Mise à jour de commande", "Order update")}</li>
							<li>{tl("Création de remboursement", "Refund create")}</li>
						</ul>
					</Step>
					<Step n={3}>
						<p>
							{tl(
								"Sous la liste des webhooks, Shopify affiche « Vos webhooks seront signés avec … ». Copiez cette clé et collez-la ici :",
								"Under the webhook list, Shopify shows “Your webhooks will be signed with …”. Copy that key and paste it here:",
							)}
						</p>
						<ShopifySecretForm {...props} />
					</Step>
					<Step n={4}>
						<p>
							{tl(
								"Cliquez sur « Envoyer une notification test » à côté d’un webhook : l’état passe à « Connectée » (une commande de test n’est jamais comptée).",
								"Click “Send test notification” next to a webhook: the status turns to “Connected” (a test order is never counted).",
							)}
						</p>
					</Step>
				</ol>
			</CardContent>
		</Card>
	);
}

const ORDERS_EXAMPLE = `{
 "orders": [
  {
   "id": "1234",
   "created": "2026-12-01T10:00:00Z",
   "total": 45000,
   "refunded": 0,
   "currency": "XOF",
   "status": "completed",
   "last": { "referrer": "https://chatgpt.com", "landing": "/produits/sac" },
   "first": { "referrer": "https://www.perplexity.ai", "landing": "/" }
  }
 ]
}`;

function WooCard({ setup, org, brand }: Props & { org: string; brand: string }) {
	const example = ORDERS_EXAMPLE;
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconBrandWordpress className="size-5" aria-hidden />
					{tl("WooCommerce : extension Mentazia GEO", "WooCommerce: Mentazia GEO Plugin")}
				</CardTitle>
				<CardDescription>
					{tl(
						"L’extension (version 1.4.0 ou plus) envoie chaque commande et ses changements de statut, avec l’assistant IA de la dernière et de la première visite, gardés sur votre serveur. Sans nom, e-mail ni adresse.",
						"The plugin (version 1.4.0 or later) sends each order and its status changes, with the AI assistant of the last and first visit, kept on your server. No name, e-mail or address.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<ol className="space-y-4">
					<Step n={1}>
						<p>
							<a href={WORDPRESS_PLUGIN_URL} className="underline underline-offset-4">
								{tl("Téléchargez l’extension", "Download the plugin")}
							</a>
							{tl(
								" et installez-la (Extensions → Ajouter → Téléverser).",
								" and install it (Plugins → Add New → Upload).",
							)}
						</p>
					</Step>
					<Step n={2}>
						<p>
							{tl("Collez la clé de collecte de la marque (", "Paste the brand’s collection key (")}
							{setup.collectKeyHint ? <InlineCode>{setup.collectKeyHint}</InlineCode> : tl("à créer", "to create")}
							{tl(", page ", ", page ")}
							<Link
								to="/app/org/$org/brand/$brand/ai-traffic"
								params={{ org, brand }}
								search={{ tab: "setup" }}
								className="underline underline-offset-4"
							>
								{tl("Trafic IA → Installation", "AI Traffic → Installation")}
							</Link>
							{tl(") dans Réglages → Mentazia GEO.", ") under Settings → Mentazia GEO.")}
						</p>
					</Step>
					<Step n={3}>
						<p>
							{tl(
								"Cochez « Envoyer les commandes WooCommerce à Mentazia ». Gardez activée l’attribution des commandes de WooCommerce (WooCommerce → Réglages → Avancé → Fonctionnalités) : elle fournit le référent.",
								"Tick “Send WooCommerce orders to Mentazia”. Keep WooCommerce’s order attribution on (WooCommerce → Settings → Advanced → Features): it provides the referrer.",
							)}
						</p>
					</Step>
				</ol>
				<details className="mt-4 text-sm">
					<summary className="cursor-pointer text-muted-foreground">
						{tl(
							"Autre boutique (PrestaShop, sur mesure…) : envoyer les commandes par API",
							"Other store (PrestaShop, custom…): send orders through the API",
						)}
					</summary>
					<div className="mt-2 space-y-2">
						<p>
							{tl("POST, avec la clé de collecte en ", "POST, with the collection key as ")}
							<InlineCode>Authorization: Bearer mzk_…</InlineCode>
							{tl(
								", 200 commandes au plus ; renvoyer une commande la met à jour.",
								", 200 orders at most; sending an order again updates it.",
							)}
						</p>
						<CopyField value={setup.ordersEndpoint} label={tl("Adresse de l’API", "API address")} />
						<CodeBlock code={example} />
					</div>
				</details>
			</CardContent>
		</Card>
	);
}

function Ga4Card({ brandId, setup, view, onChanged, org, brand }: Props & { org: string; brand: string }) {
	const { busy, notice, act } = useAction(onChanged, (code) =>
		tl(`Échec de la synchronisation (${code}).`, `Sync failed (${code}).`),
	);
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconBrandGoogle className="size-5" aria-hidden />
					{tl("Google Analytics 4 : revenus e-commerce", "Google Analytics 4: E-commerce Revenue")}
				</CardTitle>
				<CardDescription>
					{tl(
						"Chaque nuit : CA des achats (purchaseRevenue) et transactions des sessions venues des IA, par transaction, page d’arrivée et première source. Utile pour les boutiques hors Shopify et WooCommerce, et pour l’estimation d’influence.",
						"Every night: purchase revenue and transactions of sessions from AI, by transaction, landing page and first source. Useful for stores outside Shopify and WooCommerce, and for the influence estimate.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<ol className="space-y-4">
					<Step n={1}>
						<p>
							{tl("Reliez la propriété GA4 dans ", "Link the GA4 property in ")}
							<Link
								to="/app/org/$org/brand/$brand/ai-traffic"
								params={{ org, brand }}
								search={{ tab: "setup" }}
								className="underline underline-offset-4"
							>
								{tl("Trafic IA → Installation", "AI Traffic → Installation")}
							</Link>
							{setup.ga4ServiceAccount
								? tl(
										` (compte à ajouter en Lecteur : ${setup.ga4ServiceAccount}).`,
										` (account to add as Viewer: ${setup.ga4ServiceAccount}).`,
									)
								: tl(
										" (la connexion Google n’est pas configurée sur ce serveur).",
										" (the Google connection is not set up on this server).",
									)}
						</p>
					</Step>
					<Step n={2}>
						<p>
							{tl(
								"Vérifiez que l’événement purchase envoie transaction_id, value et currency : c’est ce qui permet de ne pas compter deux fois une commande déjà reçue de la boutique.",
								"Check that the purchase event sends transaction_id, value and currency: that is what keeps an order already received from the store from counting twice.",
							)}
						</p>
					</Step>
					<Step n={3}>
						<Button
							variant="outline"
							disabled={busy || !view.sources.ga4.property}
							onClick={() => act(() => syncGa4RevenueFn({ data: { brandId } }))}
						>
							{tl("Synchroniser maintenant", "Sync Now")}
						</Button>
						<NoticeLine notice={notice} />
					</Step>
				</ol>
			</CardContent>
		</Card>
	);
}

export function SourcesTab(props: Props & { org: string; brand: string }) {
	return (
		<div className="space-y-6">
			<SourcesStatus view={props.view} />
			<ShopifyCard {...props} />
			<WooCard {...props} />
			<Ga4Card {...props} />
		</div>
	);
}
