import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { CodeBlock } from "@/components/code-block";
import { WebhooksSettings } from "@/components/portfolio/webhooks-settings";
import { useOrganization } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { getWebhooksFn } from "@/server/portfolio-fn";

export const Route = createFileRoute("/_authed/app/org/$org/settings/webhooks")({
	staticData: { crumb: "Webhooks" },
	loader: ({ context }) => getWebhooksFn({ data: { organizationId: context.organization.id } }),
	head: pageHead({
		title: "Webhooks",
		description: "Recevez les alertes, rapports et changements de visibilité dans Zapier, Make ou vos outils.",
	}),
	component: WebhooksPage,
});

const PAYLOAD = `{
  "id": "6f1c…",
  "type": "visibility.dropped",
  "createdAt": "2026-12-14T07:05:00.000Z",
  "organizationId": "…",
  "brand": { "id": "acme", "name": "Acme" },
  "data": { "visibility": 0.21, "previousVisibility": 0.34, "deltaPoints": -13, "windowDays": 7 }
}`;

const VERIFY = `// Node.js: header X-Mentazia-Signature = "t=<seconds>,v1=<hex>"
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  const expected = createHmac("sha256", secret).update(\`\${parts.t}.\${rawBody}\`).digest("hex");
  const fresh = Math.abs(Date.now() / 1000 - Number(parts.t)) < 300;
  return fresh && timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}`;

function Guide() {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Brancher Zapier ou Make", "Connect Zapier or Make")}</CardTitle>
				<CardDescription>
					{tl(
						"Aucune application à installer : les deux outils savent recevoir un webhook.",
						"No app to install: both tools can receive a webhook.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				<div className="space-y-1">
					<h3 className="font-medium">Zapier</h3>
					<ol className="list-decimal space-y-1 pl-5">
						<li>
							{tl(
								"Créez un Zap avec le déclencheur « Webhooks by Zapier », événement « Catch Hook ».",
								"Create a Zap with the “Webhooks by Zapier” trigger, “Catch Hook” event.",
							)}
						</li>
						<li>
							{tl(
								"Copiez l’adresse https://hooks.zapier.com/… et ajoutez-la ici avec les événements voulus.",
								"Copy the https://hooks.zapier.com/… address and add it here with the events you want.",
							)}
						</li>
						<li>
							{tl(
								"Cliquez « Envoyer un test », puis « Test trigger » dans Zapier : les champs type, brand et data apparaissent.",
								"Click “Send a Test”, then “Test trigger” in Zapier: the type, brand and data fields appear.",
							)}
						</li>
						<li>
							{tl(
								"Ajoutez un filtre « type » si un même Zap ne doit traiter qu’un événement, puis l’action (Slack, e-mail, Trello, CRM…).",
								"Add a “type” filter if one Zap should handle a single event, then the action (Slack, email, Trello, CRM…).",
							)}
						</li>
					</ol>
				</div>
				<div className="space-y-1">
					<h3 className="font-medium">Make</h3>
					<ol className="list-decimal space-y-1 pl-5">
						<li>
							{tl(
								"Ajoutez le module « Webhooks », « Custom webhook », et créez un webhook : Make donne une adresse https://hook.…make.com/….",
								"Add the “Webhooks” module, “Custom webhook”, and create a webhook: Make gives an https://hook.…make.com/… address.",
							)}
						</li>
						<li>
							{tl(
								"Ajoutez cette adresse ici, puis « Envoyer un test » : Make reconnaît la structure des données.",
								"Add that address here, then “Send a Test”: Make learns the data structure.",
							)}
						</li>
						<li>
							{tl(
								"Utilisez un routeur sur « type » pour traiter chaque événement à sa façon.",
								"Use a router on “type” to handle each event its own way.",
							)}
						</li>
					</ol>
				</div>
				<div className="space-y-2">
					<h3 className="font-medium">{tl("Contenu d’un envoi", "What Each Delivery Holds")}</h3>
					<CodeBlock code={PAYLOAD} />
				</div>
				<div className="space-y-2">
					<h3 className="font-medium">
						{tl("Vérifier la signature (votre serveur)", "Verify the Signature (Your Server)")}
					</h3>
					<p className="text-muted-foreground">
						{tl(
							"Chaque envoi porte X-Mentazia-Signature, X-Mentazia-Event et X-Mentazia-Delivery. La signature est un HMAC-SHA256 de « horodatage.corps » avec la clé du webhook, comme pour les alertes robots. Refusez un horodatage de plus de 5 minutes. Un même événement peut arriver deux fois : dédoublonnez sur id.",
							"Each delivery carries X-Mentazia-Signature, X-Mentazia-Event and X-Mentazia-Delivery. The signature is an HMAC-SHA256 of “timestamp.body” with the webhook's secret, as for crawler alerts. Reject a timestamp older than 5 minutes. An event can arrive twice: deduplicate on id.",
						)}
					</p>
					<CodeBlock code={VERIFY} />
				</div>
			</CardContent>
		</Card>
	);
}

function WebhooksPage() {
	const initial = Route.useLoaderData();
	const organization = useOrganization();
	const query = useQuery({
		queryKey: ["webhooks", organization.id],
		queryFn: () => getWebhooksFn({ data: { organizationId: organization.id } }),
		initialData: initial,
	});
	return (
		<div className="space-y-6">
			<div className="space-y-1">
				<h1 className="text-3xl font-bold">{tl("Webhooks", "Webhooks")}</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						"Envoyez les événements de toutes vos marques vers Zapier, Make, Slack ou votre propre outil : nouvelles alertes, rapports envoyés, chutes de visibilité, questions gagnées ou perdues, éléments du Kit GEO appliqués. Les événements sont relevés toutes les 5 minutes.",
						"Send events from all your brands to Zapier, Make, Slack or your own tool: new alerts, sent reports, visibility drops, questions won or lost, applied GEO Kit items. Events are checked every 5 minutes.",
					)}
				</p>
			</div>
			<WebhooksSettings organizationId={organization.id} view={query.data} refresh={() => query.refetch()} />
			<Guide />
		</div>
	);
}
