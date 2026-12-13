/**
 * Stacked columns per day, one color per series in a fixed order (validated
 * categorical palette: the identity of a series never depends on its rank), with
 * a legend, a tooltip and the same numbers as a table for anyone who can't read
 * the colors.
 */

import { getLocale, tl } from "@workspace/i18n";
import {
	type ChartConfig,
	ChartContainer,
	ChartLegend,
	ChartLegendContent,
	ChartTooltip,
} from "@workspace/ui/components/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

/** Blue, orange, aqua, yellow, magenta: passes the adjacent colorblind checks in this order. */
export const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac"] as const;
const OTHER_COLOR = "#9ca3af";
const BAR_MAX = 24;
const CORNER = 4;
const GAP = 2;
const CHART_HEIGHT = "h-[220px]";
const TICK_SIZE = 11;
const TICK_GAP = 24;
const MARGIN = { top: 8, right: 8, left: -16, bottom: 0 };
const LEGEND_HEIGHT = 32;

export interface Series {
	key: string;
	label: string;
}

const lang = () => (getLocale() === "en" ? "en-GB" : "fr-FR");

export function shortDay(day: string): string {
	return new Date(`${day}T12:00:00Z`).toLocaleDateString(lang(), { day: "numeric", month: "short" });
}

function longDay(day: string): string {
	return new Date(`${day}T12:00:00Z`).toLocaleDateString(lang(), { weekday: "long", day: "numeric", month: "long" });
}

const colorOf = (series: Series[], key: string) =>
	key === "other" ? OTHER_COLOR : SERIES_COLORS[series.findIndex((s) => s.key === key) % SERIES_COLORS.length];

type Row = { day: string } & Record<string, number | string>;

function DayTooltip({
	active,
	payload,
	series,
}: {
	active?: boolean;
	payload?: Array<{ payload?: Row }>;
	series: Series[];
}) {
	const row = payload?.[0]?.payload;
	if (!active || !row) return null;
	const total = series.reduce((sum, s) => sum + Number(row[s.key] ?? 0), 0);
	return (
		<div className="grid min-w-[10rem] gap-1.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
			<p className="font-medium">{longDay(row.day)}</p>
			{[...series].reverse().map((s) => (
				<p key={s.key} className="flex items-center gap-2">
					<span className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: colorOf(series, s.key) }} />
					<span className="text-muted-foreground">{s.label}</span>
					<span className="ml-auto font-mono tabular-nums">{Number(row[s.key] ?? 0).toLocaleString(lang())}</span>
				</p>
			))}
			<p className="flex justify-between border-t pt-1 font-medium">
				<span>{tl("Total", "Total")}</span>
				<span className="font-mono tabular-nums">{total.toLocaleString(lang())}</span>
			</p>
		</div>
	);
}

export function DailyStackChart({ data, series, caption }: { data: Row[]; series: Series[]; caption: string }) {
	const config: ChartConfig = Object.fromEntries(
		series.map((s) => [s.key, { label: s.label, color: colorOf(series, s.key) }]),
	);
	const last = series.at(-1)?.key;
	return (
		<div className="space-y-2">
			<ChartContainer config={config} className={`aspect-auto ${CHART_HEIGHT} w-full`}>
				<BarChart data={data} margin={MARGIN} accessibilityLayer>
					<CartesianGrid vertical={false} stroke="#e5e7eb" />
					<XAxis
						dataKey="day"
						tickLine={false}
						axisLine={false}
						minTickGap={TICK_GAP}
						tick={{ fontSize: TICK_SIZE }}
						tickFormatter={(value) => shortDay(String(value))}
					/>
					<YAxis tickLine={false} axisLine={false} allowDecimals={false} tick={{ fontSize: TICK_SIZE }} />
					<ChartTooltip
						cursor={{ fill: "#f3f4f6" }}
						isAnimationActive={false}
						content={<DayTooltip series={series} />}
					/>
					<ChartLegend
						verticalAlign="top"
						height={LEGEND_HEIGHT}
						content={<ChartLegendContent className="justify-start pt-0 pb-2" />}
					/>
					{series.map((s) => (
						<Bar
							key={s.key}
							dataKey={s.key}
							name={s.label}
							stackId="day"
							fill={`var(--color-${s.key})`}
							stroke="#ffffff"
							strokeWidth={GAP}
							maxBarSize={BAR_MAX}
							radius={s.key === last ? [CORNER, CORNER, 0, 0] : 0}
							isAnimationActive={false}
						/>
					))}
				</BarChart>
			</ChartContainer>
			<details className="text-sm">
				<summary className="cursor-pointer text-muted-foreground">
					{tl("Voir les chiffres", "Show the Numbers")}
				</summary>
				<div className="mt-2 max-h-64 overflow-auto rounded-lg border">
					<Table>
						<caption className="sr-only">{caption}</caption>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Jour", "Day")}</TableHead>
								{series.map((s) => (
									<TableHead key={s.key} className="text-right">
										{s.label}
									</TableHead>
								))}
							</TableRow>
						</TableHeader>
						<TableBody>
							{[...data].reverse().map((row) => (
								<TableRow key={row.day}>
									<TableCell>{shortDay(row.day)}</TableCell>
									{series.map((s) => (
										<TableCell key={s.key} className="text-right tabular-nums">
											{Number(row[s.key] ?? 0).toLocaleString(lang())}
										</TableCell>
									))}
								</TableRow>
							))}
						</TableBody>
					</Table>
				</div>
			</details>
		</div>
	);
}
