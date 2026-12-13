import { tl } from "@workspace/i18n";

/** How to pull the feed into Google Sheets, then Looker Studio, for people who have never done it. */
export function FeedHelp() {
	const formula = '=IMPORTDATA("https://…/api/feed/mzf_….csv")';
	return (
		<details className="rounded-md border p-4 text-sm">
			<summary className="cursor-pointer font-medium">
				{tl(
					"Comment l’utiliser dans Google Sheets et Looker Studio",
					"How to Use It in Google Sheets and Looker Studio",
				)}
			</summary>
			<ol className="mt-3 list-decimal space-y-2 pl-5">
				<li>{tl("Créez un lien ci-dessous et copiez-le.", "Create a link below and copy it.")}</li>
				<li>
					{tl(
						"Dans une feuille Google Sheets vide, cellule A1, collez la formule suivante en remplaçant l’adresse par votre lien :",
						"In an empty Google Sheets sheet, in cell A1, paste this formula with your link in place of the address:",
					)}
					<pre className="mt-1 overflow-x-auto rounded bg-muted p-2 text-xs">
						<code>{formula}</code>
					</pre>
					{tl(
						"Google Sheets recharge les données automatiquement (environ toutes les heures). Ajoutez ?days=365 à la fin du lien pour une année entière (90 jours par défaut).",
						"Google Sheets refreshes the data on its own (about every hour). Add ?days=365 to the end of the link for a full year (90 days by default).",
					)}
				</li>
				<li>
					{tl(
						"Dans Looker Studio : Créer › Source de données › Google Sheets, choisissez la feuille, puis construisez vos graphiques (date, modèle, visibilité…).",
						"In Looker Studio: Create › Data source › Google Sheets, pick the sheet, then build your charts (date, model, visibility…).",
					)}
				</li>
				<li>
					{tl(
						"Colonnes : date, modèle IA, réponses analysées, visibilité (0 à 1), mentions, citations, part de voix (0 à 1), sentiment (0 = négatif, 1 = positif). Remplacez .csv par .json pour un usage technique.",
						"Columns: date, AI model, answers analyzed, visibility (0 to 1), mentions, citations, share of voice (0 to 1), sentiment (0 = negative, 1 = positive). Replace .csv with .json for technical use.",
					)}
				</li>
			</ol>
			<p className="mt-3 text-muted-foreground">
				{tl(
					"Toute personne qui a le lien peut lire ces chiffres : partagez la feuille plutôt que le lien, et révoquez-le s’il circule.",
					"Anyone with the link can read these figures: share the sheet rather than the link, and revoke it if it gets around.",
				)}
			</p>
		</details>
	);
}
