import { IconAlertTriangle, IconArrowDownRight, IconArrowUpRight, IconInfoCircle } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@workspace/ui/components/tooltip";
import { getWatchFn } from "@/server/lab-fn";
import { ForecastChart } from "./forecast-chart";

const MAX_ITEMS_SHOWN = 8;
/** Five minutes: the rollups behind it refresh slower than that. */
const STALE_MS = 300_000;

function changeText(change: number, days: number): string {
	const points = Math.round(change);
	if (points === 0) return tl(`stable sur ${days} jours`, `flat over ${days} days`);
	const signed = points > 0 ? `+${points}` : `${points}`;
	return tl(`${signed} points attendus sur ${days} jours`, `${signed} points expected over ${days} days`);
}

function ItemIcon({ severity, direction }: { severity: string; direction: string }) {
	if (severity === "high") return <IconAlertTriangle className="h-4 w-4 text-amber-600" />;
	const Icon = direction === "up" ? IconArrowUpRight : IconArrowDownRight;
	return <Icon className="h-4 w-4 text-muted-foreground" />;
}

type Watch = Awaited<ReturnType<typeof getWatchFn>>;

function ForecastBlock({
	title,
	forecast,
	days,
}: {
	title: string;
	forecast: NonNullable<Watch["visibility"]>;
	days: number;
}) {
	return (
		<div>
			<ForecastChart title={title} data={forecast} />
			<p className="mt-1 text-xs text-muted-foreground">{changeText(forecast.change, days)}</p>
		</div>
	);
}

function Forecasts({ data }: { data: Watch }) {
	if (!data.visibility && !data.shareOfVoice) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					"Il faut au moins 14 jours de relevés pour une prévision.",
					"A forecast needs at least 14 days of readings.",
				)}
			</p>
		);
	}
	return (
		<div className="grid gap-4 md:grid-cols-2">
			{data.visibility ? (
				<ForecastBlock title={tl("Visibilité", "Visibility")} forecast={data.visibility} days={data.horizonDays} />
			) : null}
			{data.shareOfVoice ? (
				<ForecastBlock
					title={tl("Part de voix", "Share of Voice")}
					forecast={data.shareOfVoice}
					days={data.horizonDays}
				/>
			) : null}
		</div>
	);
}

function WatchItems({ items }: { items: Watch["items"] }) {
	if (items.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					"Rien d’inhabituel cette semaine : pas de chute, pas de concurrent qui passe devant, pas de nouvelle source notable.",
					"Nothing unusual this week: no drop, no competitor moving ahead, no notable new source.",
				)}
			</p>
		);
	}
	return (
		<ul className="divide-y rounded-lg border">
			{items.slice(0, MAX_ITEMS_SHOWN).map((item) => (
				<li key={item.key} className="flex gap-3 p-3">
					<span className="mt-0.5 shrink-0" aria-hidden="true">
						<ItemIcon severity={item.severity} direction={item.direction} />
					</span>
					<div className="min-w-0">
						<p className="text-sm font-medium">
							{item.severity === "high" ? (
								<span className="mr-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
									{tl("Important", "Important")}
								</span>
							) : null}
							{item.title}
						</p>
						<p className="text-sm text-muted-foreground">{item.explanation}</p>
					</div>
				</li>
			))}
		</ul>
	);
}

/** "À surveiller": forecasts, unusual moves and what changed this week, each with its reason. */
export function WatchPanel({ brandId }: { brandId: string }) {
	const { data, isPending, error } = useQuery({
		queryKey: ["lab-watch", brandId],
		queryFn: () => getWatchFn({ data: { brandId } }),
		staleTime: STALE_MS,
	});

	return (
		<Card>
			<CardHeader className="pb-2">
				<CardTitle className="flex items-center gap-1.5 text-base">
					{tl("À surveiller", "Worth Watching")}
					<Tooltip>
						<TooltipTrigger
							render={
								<IconInfoCircle
									className="h-4 w-4 cursor-help text-muted-foreground"
									aria-label={tl("Méthode", "Method")}
								/>
							}
						/>
						<TooltipContent className="max-w-sm text-sm font-normal">
							{tl(
								"Prévision par lissage exponentiel de Holt à tendance amortie, choisi sur les erreurs passées ; la bande couvre 80 % des valeurs attendues. Les anomalies comparent les 7 derniers jours aux 4 semaines d’avant et ne sont signalées que si l’écart est grand et très improbable par hasard. Hors questions qui citent votre marque.",
								"Forecast by Holt’s exponential smoothing with a damped trend, tuned on past errors; the band covers 80% of expected values. Anomalies compare the last 7 days with the 4 weeks before and are flagged only when the gap is large and very unlikely by chance. Questions naming your brand are left out.",
							)}
						</TooltipContent>
					</Tooltip>
				</CardTitle>
			</CardHeader>
			<CardContent className="space-y-4">
				{isPending ? (
					<Skeleton className="h-48 w-full" />
				) : error ? (
					<p className="text-sm text-destructive">{error.message}</p>
				) : (
					<>
						<Forecasts data={data} />
						<WatchItems items={data.items} />
					</>
				)}
			</CardContent>
		</Card>
	);
}
