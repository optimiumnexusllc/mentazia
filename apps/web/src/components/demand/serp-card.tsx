/** Google AI Overviews and AI Mode for the brand's tracked keywords. */

import { Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { formatWhen } from "@/components/search-engines/labels";
import { Stat } from "@/components/search-engines/ui-parts";
import type { DemandPage } from "@/server/demand-core";

type Serp = DemandPage["serp"];
const SHOWN_SOURCES = 3;

function YesNo({ value, yes, no }: { value: boolean; yes: string; no: string }) {
	return (
		<span className={value ? "font-medium text-emerald-800" : "text-muted-foreground"}>
			{value ? `✓ ${yes}` : `– ${no}`}
		</span>
	);
}

function AiModeCell({ row }: { row: Serp["keywords"][number] }) {
	if (!row.aiMode)
		return <span className="text-xs text-muted-foreground">{tl("Pas encore vérifié", "Not checked yet")}</span>;
	return (
		<div className="text-sm">
			<YesNo value={row.aiMode.cited} yes={tl("Citée", "Cited")} no={tl("Non citée", "Not cited")} />
			<p className="text-xs text-muted-foreground">
				{row.aiMode.sources
					.slice(0, SHOWN_SOURCES)
					.map((source) => source.domain)
					.join(", ")}
			</p>
		</div>
	);
}

export function SerpCard({ serp, org, brand }: { serp: Serp; org: string; brand: string }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Google AI Overviews et AI Mode", "Google AI Overviews and AI Mode")}</CardTitle>
				<CardDescription>
					{tl(
						"Pour vos mots-clés suivis : Google affiche-t-il une réponse IA, vous cite-t-elle, et quelles sources cite-t-elle ? Lu sur la page de résultats déjà vérifiée pour vos positions (sans coût en plus) ; AI Mode est vérifié une fois par mois pour vos 20 mots-clés principaux.",
						"For your tracked keywords: does Google show an AI answer, does it cite you, and which sources does it cite? Read from the results page already checked for your positions (no extra cost); AI Mode is checked once a month for your top 20 keywords.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{serp.keywords.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Aucun mot-clé vérifié pour l’instant. Ajoutez des mots-clés dans ",
							"No keyword checked yet. Add keywords in ",
						)}
						<Link
							to="/app/org/$org/brand/$brand/search-engines"
							params={{ org, brand }}
							search={{ tab: "positions" }}
							className="underline"
						>
							{tl("Référencement › Positions", "Search Engines › Positions")}
						</Link>
						.
					</p>
				) : (
					<>
						<div className="grid gap-3 sm:grid-cols-3">
							<Stat label={tl("Mots-clés vérifiés", "Keywords Checked")} value={String(serp.keywords.length)} />
							<Stat label={tl("Avec un AI Overview", "With an AI Overview")} value={String(serp.withOverview)} />
							<Stat label={tl("Où vous êtes cité", "Where You Are Cited")} value={String(serp.cited)} />
						</div>
						{serp.topSources.length > 0 && (
							<section>
								<h3 className="mb-1 text-sm font-semibold">{tl("Sources les plus citées", "Most Cited Sources")}</h3>
								<ul className="flex flex-wrap gap-2 text-sm">
									{serp.topSources.map((source) => (
										<li
											key={source.domain}
											className={`rounded border px-2 py-0.5 ${source.isBrand ? "border-primary font-medium" : ""}`}
										>
											{source.domain} · {source.keywords}
											{source.isBrand && <span className="ml-1 text-xs">({tl("vous", "you")})</span>}
										</li>
									))}
								</ul>
							</section>
						)}
						<div className="overflow-x-auto rounded-lg border">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{tl("Mot-clé", "Keyword")}</TableHead>
										<TableHead>{tl("AI Overview", "AI Overview")}</TableHead>
										<TableHead>{tl("Sources citées", "Cited Sources")}</TableHead>
										<TableHead>{tl("AI Mode", "AI Mode")}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{serp.keywords.map((row) => (
										<TableRow key={row.keyword}>
											<TableCell className="max-w-56 whitespace-normal align-top">
												<p className="font-medium">{row.keyword}</p>
												<p className="text-xs text-muted-foreground">{formatWhen(row.checkedAt)}</p>
											</TableCell>
											<TableCell className="align-top text-sm">
												{row.aiOverview ? (
													<YesNo
														value={row.overviewCited}
														yes={tl("Vous cite", "Cites you")}
														no={tl("Ne vous cite pas", "Doesn’t cite you")}
													/>
												) : (
													<span className="text-muted-foreground">{tl("Pas d’AI Overview", "No AI Overview")}</span>
												)}
											</TableCell>
											<TableCell className="max-w-72 whitespace-normal align-top text-sm">
												{row.sources.slice(0, SHOWN_SOURCES).map((source) => (
													<p key={source.url} className="truncate" title={source.url}>
														{source.domain}
													</p>
												))}
												{row.competitorsCited.length > 0 && (
													<p className="text-xs text-rose-800">
														{tl("Concurrents :", "Competitors:")} {row.competitorsCited.join(", ")}
													</p>
												)}
											</TableCell>
											<TableCell className="align-top">
												<AiModeCell row={row} />
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					</>
				)}
			</CardContent>
		</Card>
	);
}
