/** How the figures are made, what they rest on, the month's data budget, and a refresh by hand. */

import { IconRefresh } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { useState } from "react";
import { formatWhen } from "@/components/search-engines/labels";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import type { DemandPage } from "@/server/demand-core";
import { refreshDemandFn } from "@/server/demand-fn";
import { noteMessage, sourceLabel } from "./labels";

const PERCENT = 100;
const CENTS = 2;

function modeText(mode: DemandPage["mode"]): string {
	if (mode === "full") {
		return tl(
			"Mode complet : volumes DataForSEO, Search Console, Bing et réponses IA suivies.",
			"Full mode: DataForSEO volumes, Search Console, Bing and tracked AI answers.",
		);
	}
	if (mode === "search-data") {
		return tl(
			"Mode réduit : sans DataForSEO, les estimations reposent sur vos impressions Search Console et Bing, avec des fourchettes plus larges. Les sujets sans impressions restent sans estimation.",
			"Reduced mode: without DataForSEO, estimates rest on your Search Console and Bing impressions, with wider ranges. Topics without impressions stay without an estimate.",
		);
	}
	return tl(
		"Aucune source de volume n’est configurée : seuls les sujets et la part de voix sont affichés.",
		"No volume source is set up: only topics and share of voice are shown.",
	);
}

export function MethodCard({ brandId, data }: { brandId: string; data: DemandPage }) {
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const refresh = async () => {
		setBusy(true);
		setNotice(null);
		try {
			await refreshDemandFn({ data: { brandId, topics: true, discovery: true } });
			setNotice({
				ok: true,
				text: tl(
					"Mesure lancée. Les résultats arrivent d’ici quelques minutes : actualisez la page.",
					"Measurement started. Results arrive within a few minutes: refresh the page.",
				),
			});
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	const { budget } = data;
	const used = budget.limitUsd > 0 ? Math.min(1, budget.spentUsd / budget.limitUsd) : null;
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					{tl("Méthode et sources", "Method and Sources")}
					<Badge variant="outline">{tl("Estimation", "Estimate")}</Badge>
				</CardTitle>
				<CardDescription>{modeText(data.mode)}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3 text-sm">
				<details>
					<summary className="cursor-pointer font-medium">
						{tl("Comment ces chiffres sont estimés", "How These Figures Are Estimated")}
					</summary>
					<ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
						<li>
							{tl(
								"Personne ne publie le nombre de questions posées à ChatGPT ou Gemini : chaque chiffre est une estimation, jamais une mesure.",
								"Nobody publishes how many questions ChatGPT or Gemini receive: every figure is an estimate, never a measurement.",
							)}
						</li>
						<li>
							{tl(
								"Sources combinées : le volume IA estimé par DataForSEO (à partir des questions des AI Overviews de Google), les recherches Google (Google Ads), et vos impressions réelles Search Console et Bing. Les recherches sont converties en prompts IA avec un ratio calé sur les mots-clés de votre marché quand c’est possible.",
								"Combined sources: DataForSEO’s AI volume (from the questions of Google’s AI Overviews), Google searches (Google Ads), and your real Search Console and Bing impressions. Searches are converted to AI prompts with a ratio fitted on your market’s keywords when possible.",
							)}
						</li>
						<li>
							{tl(
								`Chaque source a sa marge d’erreur ; les plus sûres pèsent le plus. Les recherches partagent le même ratio : son incertitude compte une fois, quel que soit le nombre de sources de recherche. La fourchette couvre ${Math.round(data.interval * PERCENT)} % des valeurs probables ; plus elle est étroite, plus la confiance est élevée.`,
								`Each source has its own margin of error; the surest weigh most. Searches share the same ratio: its uncertainty counts once, however many search sources there are. The range covers ${Math.round(data.interval * PERCENT)} % of likely values; the narrower it is, the higher the confidence.`,
							)}
						</li>
						<li>
							{tl(
								"Dans un sujet, le mot-clé le plus fort compte en entier et les autres à moitié, car ils se recoupent. Les prompts sont regroupés par mots en commun (les mots rares comptent plus), sans modèle opaque.",
								"Within a topic, the strongest keyword counts in full and the others by half, as they overlap. Prompts are grouped by shared words (rare words count more), with no opaque model.",
							)}
						</li>
					</ul>
				</details>
				<p>
					{tl("Sujets mesurés :", "Topics measured:")} {formatWhen(data.topicsAt)} ·{" "}
					{tl("Prompts recherchés :", "Prompts researched:")} {formatWhen(data.discoveredAt)}
				</p>
				{data.sources.length > 0 && (
					<p className="text-muted-foreground">
						{tl("Sources utilisées :", "Sources used:")} {data.sources.map(sourceLabel).join(", ")}
					</p>
				)}
				{data.notes.map((note) => (
					<p key={note} className="text-amber-800">
						{noteMessage(note)}
					</p>
				))}
				<p className="text-muted-foreground">
					{used === null
						? tl("Pas de budget de données sur cette offre.", "No data budget on this plan.")
						: tl(
								`Budget de données du mois : ${budget.spentUsd.toFixed(CENTS)} $ sur ${budget.limitUsd.toFixed(CENTS)} $ (${Math.round(used * PERCENT)} %).`,
								`Data budget this month: $${budget.spentUsd.toFixed(CENTS)} of $${budget.limitUsd.toFixed(CENTS)} (${Math.round(used * PERCENT)} %).`,
							)}{" "}
					{tl(
						"Mise à jour automatique : sujets chaque mois, prompts chaque semaine.",
						"Automatic updates: topics monthly, prompts weekly.",
					)}
				</p>
				<Button variant="outline" onClick={refresh} disabled={busy}>
					<IconRefresh className={busy ? "animate-spin" : ""} />
					{tl("Mesurer maintenant", "Measure Now")}
				</Button>
				<NoticeLine notice={notice} />
			</CardContent>
		</Card>
	);
}
