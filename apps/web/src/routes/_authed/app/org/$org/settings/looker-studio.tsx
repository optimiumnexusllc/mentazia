import { createFileRoute, Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { CopyField } from "@/components/copy-button";
import { useOrganization } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { getLookerStudioFn } from "@/server/portfolio-fn";

export const Route = createFileRoute("/_authed/app/org/$org/settings/looker-studio")({
	staticData: { crumb: "Looker Studio" },
	loader: ({ context }) => getLookerStudioFn({ data: { organizationId: context.organization.id } }),
	head: pageHead({
		title: "Looker Studio",
		description: "Vos chiffres de visibilité IA dans Looker Studio, marque par marque et jour par jour.",
	}),
	component: LookerStudioPage,
});

const FIELDS: [string, () => string][] = [
	["Marque / Brand", () => tl("nom et identifiant de la marque", "brand name and ID")],
	["Date", () => tl("jour UTC", "UTC day")],
	[
		tl("Modèle IA", "AI Model"),
		() => tl("ChatGPT, Gemini… ou « all » tous modèles confondus", "ChatGPT, Gemini… or “all” across models"),
	],
	[
		tl("Réponses, Mentions, Citations", "Answers, Mentions, Citations"),
		() => tl("des nombres, à additionner", "counts, to sum"),
	],
	[
		tl("Visibilité, Part de voix, Sentiment", "Visibility, Share of Voice, Sentiment"),
		() =>
			tl(
				"des ratios de 0 à 1 par jour ; pour une période, préférez SUM(Mentions)/SUM(Réponses) dans un champ calculé",
				"0–1 ratios per day; over a period, prefer SUM(Mentions)/SUM(Answers) in a calculated field",
			),
	],
];

function LookerStudioPage() {
	const view = Route.useLoaderData();
	const organization = useOrganization();
	return (
		<div className="space-y-6">
			<div className="space-y-1">
				<h1 className="text-3xl font-bold">Looker Studio</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						"Le connecteur Mentazia lit vos chiffres avec une clé d’API, sans passer par une feuille de calcul : une ligne par marque, jour et modèle IA. Idéal pour mettre la visibilité IA dans les rapports que vos clients lisent déjà.",
						"The Mentazia connector reads your figures with an API key, without a spreadsheet in between: one row per brand, day and AI model. Ideal for putting AI visibility in the reports your clients already read.",
					)}
				</p>
			</div>

			<Card>
				<CardHeader>
					<CardTitle>{tl("Mise en place", "Setup")}</CardTitle>
				</CardHeader>
				<CardContent className="space-y-4 text-sm">
					<ol className="list-decimal space-y-3 pl-5">
						<li className="space-y-2">
							<p>
								{tl(
									"Créez une clé d’API avec le droit « lecture » (read). Vous pouvez la limiter à certaines marques : le connecteur ne verra qu’elles.",
									"Create an API key with the “read” scope. You can limit it to some brands: the connector will only see those.",
								)}
							</p>
							{view.canCreateKeys ? (
								<Link
									to="/app/org/$org/settings/api-keys"
									params={{ org: organization.slug }}
									className={buttonVariants({ variant: "outline", size: "sm" })}
								>
									{tl("Créer une clé d’API", "Create an API Key")}
								</Link>
							) : (
								<p className="text-muted-foreground">
									{tl("Demandez-la à un administrateur de l’organisation.", "Ask an organization admin for one.")}
								</p>
							)}
						</li>
						<li className="space-y-2">
							<p>
								{tl(
									"Ouvrez le connecteur dans Looker Studio, autorisez-le, puis collez la clé quand il la demande.",
									"Open the connector in Looker Studio, authorize it, then paste the key when asked.",
								)}
							</p>
							{view.connectorUrl ? (
								<a
									href={view.connectorUrl}
									target="_blank"
									rel="noreferrer noopener"
									className={buttonVariants({ size: "sm" })}
								>
									{tl("Ouvrir le connecteur Mentazia", "Open the Mentazia Connector")}
								</a>
							) : (
								<p className="text-muted-foreground">
									{tl(
										"Le lien du connecteur n’est pas encore configuré sur cette instance : demandez-le au support.",
										"The connector link isn't configured on this instance yet: ask support for it.",
									)}
								</p>
							)}
						</li>
						<li>
							{tl(
								"Choisissez une marque (ou toutes) et le détail par modèle IA, puis créez le rapport. Les données couvrent la période choisie dans Looker Studio, deux ans au plus par requête.",
								"Pick a brand (or all) and the per-model detail, then create the report. Data covers the date range chosen in Looker Studio, two years at most per request.",
							)}
						</li>
					</ol>
					<div className="space-y-2">
						<p className="font-medium">{tl("Adresse de l’API", "API Address")}</p>
						<CopyField value={view.apiUrl} label={tl("Adresse de l’API", "API address")} />
						<p className="text-muted-foreground">
							{tl(
								"Les données viennent de GET /brands/{brandId}/timeseries, documenté dans la référence de l’API.",
								"Data comes from GET /brands/{brandId}/timeseries, documented in the API reference.",
							)}
						</p>
					</div>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>{tl("Champs disponibles", "Available Fields")}</CardTitle>
					<CardDescription>
						{tl(
							"Les mêmes définitions que le tableau de bord : questions actives et non marquées.",
							"The same definitions as the dashboard: active, unbranded questions.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<dl className="space-y-2 text-sm">
						{FIELDS.map(([name, meaning]) => (
							<div key={name} className="grid gap-1 sm:grid-cols-[16rem_1fr]">
								<dt className="font-medium">{name}</dt>
								<dd className="text-muted-foreground">{meaning()}</dd>
							</div>
						))}
					</dl>
				</CardContent>
			</Card>

			<p className="text-sm text-muted-foreground">
				{tl(
					"Sans connecteur, le flux CSV de chaque marque (page Partage et rapports) fonctionne aussi dans Google Sheets puis Looker Studio.",
					"Without the connector, each brand's CSV feed (Sharing and Reports page) also works through Google Sheets then Looker Studio.",
				)}
			</p>
		</div>
	);
}
