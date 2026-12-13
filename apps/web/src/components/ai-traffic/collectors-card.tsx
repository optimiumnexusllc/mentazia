/** "Installation": the ready-to-paste collectors for servers and CDNs, and the alert webhook. */

import { IconBell, IconServer } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import {
	cloudflareWorkerSnippet,
	logpushJob,
	netlifySnippet,
	nextSnippet,
	nodeSnippet,
	phpSnippet,
	pythonSnippet,
	type SnippetOptions,
} from "@workspace/lib/ai-bots/collectors";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { type ReactNode, useState } from "react";
import { CodeBlock, InlineCode } from "@/components/code-block";
import { CopyField } from "@/components/copy-button";
import { AdminOnlyNote, NoticeLine, useAction } from "@/components/search-engines/ui-parts";
import { type AiTrafficSetup, setAlertWebhookFn } from "@/server/ai-traffic-fn";

interface Collector {
	id: string;
	label: string;
	intro: () => ReactNode;
	code?: (options: SnippetOptions) => string;
	after?: () => ReactNode;
}

const COLLECTORS: Collector[] = [
	{
		id: "cloudflare",
		label: "Cloudflare Worker",
		intro: () =>
			tl(
				"Le plus complet si votre site passe par Cloudflare : code HTTP, poids, temps de réponse et défis du pare-feu, sans ralentir la page (l’envoi part après la réponse, avec ctx.waitUntil). Workers & Pages → Créer → collez ce code, ajoutez le secret MENTAZIA_COLLECT_KEY, puis une route example.com/*.",
				"The most complete if your site goes through Cloudflare: status code, size, response time and firewall challenges, without slowing the page (the report leaves after the response, with ctx.waitUntil). Workers & Pages → Create → paste this code, add the MENTAZIA_COLLECT_KEY secret, then a route example.com/*.",
			),
		code: cloudflareWorkerSnippet,
		after: () =>
			tl(
				"Les requêtes bloquées par le pare-feu de Cloudflare n’atteignent pas le Worker : pour les voir, ajoutez Logpush (onglet suivant).",
				"Requests blocked by Cloudflare’s firewall never reach the Worker: to see them, add Logpush (next tab).",
			),
	},
	{
		id: "logpush",
		label: "Cloudflare Logpush",
		intro: () =>
			tl(
				"Cloudflare envoie lui-même ses journaux, filtrés sur le trafic IA, y compris les requêtes bloquées ou mises au défi (offres Enterprise, ou Pro/Business selon l’option Logpush). Créez la tâche avec l’API (POST /zones/{zone_id}/logpush/jobs) avec ce corps :",
				"Cloudflare sends its own logs, filtered to AI traffic, including blocked or challenged requests (Enterprise plans, or Pro/Business with the Logpush option). Create the job with the API (POST /zones/{zone_id}/logpush/jobs) and this body:",
			),
		code: logpushJob,
		after: () =>
			tl(
				"Pour vérifier les signatures des agents, ajoutez les en-têtes Signature, Signature-Input et Signature-Agent aux champs personnalisés de la zone (RequestHeaders).",
				"To verify agent signatures, add the Signature, Signature-Input and Signature-Agent headers to the zone’s custom fields (RequestHeaders).",
			),
	},
	{
		id: "node",
		label: "Node.js / Express",
		intro: () =>
			tl(
				"Un middleware sans dépendance : enregistrez-le avant vos routes (app.use(mentaziaAi)). Les événements partent par lots toutes les 10 secondes.",
				"A dependency-free middleware: register it before your routes (app.use(mentaziaAi)). Events leave in batches every 10 seconds.",
			),
		code: nodeSnippet,
	},
	{
		id: "next",
		label: "Next.js / Vercel",
		intro: () =>
			tl(
				"À placer dans middleware.ts, à la racine du projet. Le middleware passe avant la page : il ne connaît pas le code HTTP final, donc les erreurs servies aux robots n’apparaîtront pas (préférez Cloudflare si vous l’utilisez).",
				"Put it in middleware.ts, at the project’s root. Middleware runs before the page: it doesn’t know the final status code, so errors served to crawlers won’t show (prefer Cloudflare if you use it).",
			),
		code: nextSnippet,
	},
	{
		id: "netlify",
		label: "Netlify",
		intro: () =>
			tl(
				"Une Edge Function : enregistrez ce fichier sous netlify/edge-functions/mentazia-ai.js et ajoutez la variable MENTAZIA_COLLECT_KEY.",
				"An Edge Function: save this file as netlify/edge-functions/mentazia-ai.js and add the MENTAZIA_COLLECT_KEY variable.",
			),
		code: netlifySnippet,
	},
	{
		id: "php",
		label: "PHP",
		intro: () =>
			tl(
				"Pour un site PHP sans WordPress : incluez ce fichier en tête de index.php. L’envoi a lieu après la réponse (fastcgi_finish_request) et n’attend pas plus de 2 secondes.",
				"For a PHP site without WordPress: include this file at the top of index.php. The report is sent after the response (fastcgi_finish_request) and waits 2 seconds at most.",
			),
		code: phpSnippet,
	},
	{
		id: "python",
		label: "Python",
		intro: () =>
			tl(
				"Django (ajoutez « mentazia_ai.MentaziaAiMiddleware » en tête de MIDDLEWARE) ou Flask (mentazia_ai.init_flask(app)). Bibliothèque standard seulement ; envoi en arrière-plan.",
				"Django (add “mentazia_ai.MentaziaAiMiddleware” at the top of MIDDLEWARE) or Flask (mentazia_ai.init_flask(app)). Standard library only; sent in the background.",
			),
		code: pythonSnippet,
	},
	{
		id: "shopify",
		label: "Shopify",
		intro: () =>
			tl(
				"Shopify ne laisse ni ajouter de code côté serveur ni placer son propre Cloudflare devant la boutique : les passages des robots IA ne peuvent pas être relevés. Les pixels personnalisés tournent dans un cadre isolé dont l’origine n’est pas votre domaine, que Mentazia refuse pour éviter les fausses visites. Pour les visites et ventes venues des IA, reliez Google Analytics 4 (carte ci-dessous) : l’intégration GA4 de Shopify transmet les achats.",
				"Shopify neither lets you add server-side code nor put your own Cloudflare in front of the store: AI crawler visits can’t be recorded. Custom pixels run in a sandbox whose origin isn’t your domain, which Mentazia refuses to prevent forged visits. For visits and sales coming from AI, link Google Analytics 4 (card below): Shopify’s GA4 integration reports purchases.",
			),
	},
];

export function CollectorsCard({ endpoint, keyPlaceholder }: { endpoint: string; keyPlaceholder: string }) {
	const options = { endpoint, key: keyPlaceholder };
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconServer className="size-5" aria-hidden />
					{tl("Votre serveur ou votre CDN", "Your Server or CDN")}
				</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Un petit intercepteur prêt à coller, qui repère les robots et agents IA (y compris les agents qui signent leurs requêtes) et envoie leur passage à Mentazia sans ralentir vos pages. Remplacez ",
						"A small ready-to-paste interceptor that spots AI crawlers and agents (including agents that sign their requests) and reports their visit to Mentazia without slowing your pages. Replace ",
					)}
					<InlineCode>{keyPlaceholder}</InlineCode>
					{tl(
						" par votre clé, ou mieux, mettez-la dans une variable d’environnement.",
						" with your key, or better, put it in an environment variable.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Tabs defaultValue={COLLECTORS[0]?.id} className="gap-4">
					<TabsList className="h-auto max-w-full flex-wrap justify-start">
						{COLLECTORS.map((collector) => (
							<TabsTrigger key={collector.id} value={collector.id}>
								{collector.label}
							</TabsTrigger>
						))}
					</TabsList>
					{COLLECTORS.map((collector) => (
						<TabsContent key={collector.id} value={collector.id} className="space-y-3 text-sm">
							<p className="max-w-3xl">{collector.intro()}</p>
							{collector.code && <CodeBlock code={collector.code(options)} />}
							{collector.after && <p className="max-w-3xl text-xs text-muted-foreground">{collector.after()}</p>}
						</TabsContent>
					))}
				</Tabs>
			</CardContent>
		</Card>
	);
}

const VERIFY_SNIPPET = `// Node.js: check X-Mentazia-Signature before trusting the body.
const crypto = require("node:crypto");
function isFromMentazia(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  const expected = crypto.createHmac("sha256", secret).update(parts.t + "." + rawBody).digest("hex");
  const given = Buffer.from(parts.v1 || "");
  const wanted = Buffer.from(expected);
  const fresh = Math.abs(Date.now() / 1000 - Number(parts.t)) < 300;
  return fresh && given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}`;

export function WebhookCard({
	brandId,
	setup,
	onChanged,
}: {
	brandId: string;
	setup: AiTrafficSetup;
	onChanged: () => Promise<void>;
}) {
	const [url, setUrl] = useState(setup.webhookUrl ?? "");
	const [secret, setSecret] = useState<string | null>(null);
	const { busy, notice, act } = useAction(onChanged, () => "");
	const save = (next: string | null) =>
		act(async () => {
			const result = await setAlertWebhookFn({ data: { brandId, url: next } });
			setSecret(result.secret);
			return result;
		});
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconBell className="size-5" aria-hidden />
					{tl("Alertes par webhook (facultatif)", "Alerts by Webhook (Optional)")}
				</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Les alertes figurent déjà sur l’onglet En continu et dans le bilan du lundi. Pour les recevoir aussi dans Slack, Make, Zapier ou votre outil, indiquez une adresse HTTPS : chaque nouvelle alerte y est envoyée une fois, en JSON, signée par HMAC-SHA256 (en-tête X-Mentazia-Signature).",
						"Alerts already show on the Live tab and in the Monday report. To get them in Slack, Make, Zapier or your own tool too, enter an HTTPS address: each new alert is sent there once, as JSON, signed with HMAC-SHA256 (X-Mentazia-Signature header).",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				{!setup.canManage ? (
					<AdminOnlyNote>
						{setup.webhookUrl
							? tl(`Webhook : ${setup.webhookUrl}`, `Webhook: ${setup.webhookUrl}`)
							: tl("Aucun webhook.", "No webhook.")}
					</AdminOnlyNote>
				) : (
					<div className="space-y-2">
						<Label htmlFor="ai-webhook-url">{tl("Adresse du webhook", "Webhook Address")}</Label>
						<div className="flex flex-col gap-2 sm:flex-row">
							<Input
								id="ai-webhook-url"
								type="url"
								inputMode="url"
								className="sm:max-w-lg"
								placeholder="https://hooks.example.com/mentazia"
								value={url}
								onChange={(event) => setUrl(event.target.value)}
							/>
							<Button disabled={busy || url.trim() === ""} onClick={() => save(url.trim())}>
								{setup.webhookUrl ? tl("Remplacer", "Replace") : tl("Enregistrer", "Save")}
							</Button>
							{setup.webhookUrl && (
								<Button
									variant="outline"
									disabled={busy}
									onClick={() => {
										setUrl("");
										save(null);
									}}
								>
									{tl("Supprimer", "Remove")}
								</Button>
							)}
						</div>
					</div>
				)}
				{secret && (
					<div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
						<p className="font-medium">
							{tl(
								"Copiez le secret de signature maintenant : il ne sera plus affiché.",
								"Copy the signing secret now: it won’t be shown again.",
							)}
						</p>
						<CopyField value={secret} label={tl("Secret de signature", "Signing secret")} className="sm:max-w-xl" />
					</div>
				)}
				{(setup.webhookUrl || secret) && (
					<details>
						<summary className="cursor-pointer text-muted-foreground">
							{tl("Vérifier la signature", "Verify the signature")}
						</summary>
						<div className="mt-2">
							<CodeBlock code={VERIFY_SNIPPET} />
						</div>
					</details>
				)}
				<NoticeLine notice={notice} />
			</CardContent>
		</Card>
	);
}
