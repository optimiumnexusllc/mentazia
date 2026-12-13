/** What the interceptor reported serving over 30 days, per crawler. Counts, never estimates. */

import { useQuery } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { getEdgeStatsFn } from "@/server/edge-fn";
import { botName } from "./labels";

export function EdgeStatsCard({ brandId, collects }: { brandId: string; collects: boolean }) {
	const { data, isPending, error } = useQuery({
		queryKey: ["edge-stats", brandId],
		queryFn: () => getEdgeStatsFn({ data: { brandId } }),
	});
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Ce que l’intercepteur a servi", "What the Interceptor Served")}</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Pages en Markdown servies, et pages enrichies (données structurées, FAQ) vues par les robots IA, sur 30 jours, telles que l’intercepteur les signale.",
						"Markdown pages served, and enriched pages (structured data, FAQ) seen by AI crawlers, over 30 days, as the interceptor reports them.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3">
				{!collects && (
					<p className="text-sm text-muted-foreground">
						{tl(
							"L’intercepteur de cette plateforme ne remonte pas ces chiffres : utilisez la collecte par journaux d’accès (Trafic IA → Installation).",
							"This platform’s interceptor does not report these figures: use access log collection (AI traffic → Setup).",
						)}
					</p>
				)}
				{isPending && <Skeleton className="h-24 w-full" />}
				{error && <p className="text-sm text-destructive">{error.message}</p>}
				{data && (
					<>
						<p className="text-sm">
							<span className="font-medium tabular-nums">{data.markdown}</span>{" "}
							{tl("pages Markdown servies", "Markdown pages served")} ·{" "}
							<span className="font-medium tabular-nums">{data.html}</span>{" "}
							{tl("pages enrichies vues par des robots IA", "enriched pages seen by AI crawlers")}
						</p>
						{data.byBot.length > 0 ? (
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>{tl("Robot", "Crawler")}</TableHead>
										<TableHead className="text-right">{tl("Markdown", "Markdown")}</TableHead>
										<TableHead className="text-right">{tl("Pages enrichies", "Enriched Pages")}</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{data.byBot.map((bot) => (
										<TableRow key={bot.botId}>
											<TableCell>{botName(bot.botId)}</TableCell>
											<TableCell className="text-right tabular-nums">{bot.markdown}</TableCell>
											<TableCell className="text-right tabular-nums">{bot.html}</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						) : (
							<p className="text-sm text-muted-foreground">
								{tl("Rien de signalé pour l’instant.", "Nothing reported yet.")}
							</p>
						)}
					</>
				)}
			</CardContent>
		</Card>
	);
}
