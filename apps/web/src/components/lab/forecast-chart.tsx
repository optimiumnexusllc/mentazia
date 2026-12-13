import { tl } from "@workspace/i18n";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@workspace/ui/components/chart";
import { Area, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { formatLongDate, formatShortDate } from "@/lib/chart-utils";

export interface ForecastData {
	history: { date: string; value: number }[];
	points: { date: string; value: number; low: number; high: number }[];
	change: number;
}

interface Row {
	date: string;
	observed?: number;
	forecast?: number;
	band?: [number, number];
}

/** One series per chart: the brand's own measure, observed then forecast. */
const SERIES_COLOR = "#4338ca";
const BAND_OPACITY = 0.14;
const PERCENT_TICKS = [0, 25, 50, 75, 100];
const DASH = "5 4";
const LEGEND_BAND_OPACITY = 0.25;
const WEEK = 7;

function rows(data: ForecastData): Row[] {
	const last = data.history.at(-1);
	const observed: Row[] = data.history.map((point) =>
		// The forecast starts on the last observed day, so the two read as one path.
		point === last
			? { date: point.date, observed: point.value, forecast: point.value, band: [point.value, point.value] }
			: { date: point.date, observed: point.value },
	);
	const ahead: Row[] = data.points.map((point) => ({
		date: point.date,
		forecast: point.value,
		band: [point.low, point.high],
	}));
	return [...observed, ...ahead];
}

const round = (value: number | undefined) => (value === undefined ? "–" : `${Math.round(value)} %`);

export function ForecastChart({ title, data }: { title: string; data: ForecastData }) {
	const config: ChartConfig = {
		observed: { label: tl("Observé", "Observed"), color: SERIES_COLOR },
		forecast: { label: tl("Prévision", "Forecast"), color: SERIES_COLOR },
	};
	const chartRows = rows(data);
	return (
		<figure className="space-y-1">
			<figcaption className="text-sm font-medium">{title}</figcaption>
			<ChartContainer config={config} className="aspect-auto h-[180px] w-full">
				<ComposedChart data={chartRows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
					<CartesianGrid vertical={false} strokeDasharray="3 3" />
					<XAxis
						dataKey="date"
						tickLine={false}
						axisLine={false}
						tickMargin={8}
						minTickGap={48}
						tick={{ fontSize: 11 }}
						tickFormatter={(value) => formatShortDate(String(value))}
					/>
					<YAxis
						tickLine={false}
						axisLine={false}
						domain={[0, 100]}
						ticks={PERCENT_TICKS}
						tick={{ fontSize: 11 }}
						tickFormatter={(value) => `${value}%`}
					/>
					<Area
						dataKey="band"
						stroke="none"
						fill={SERIES_COLOR}
						fillOpacity={BAND_OPACITY}
						isAnimationActive={false}
						activeDot={false}
					/>
					<Line dataKey="observed" stroke={SERIES_COLOR} strokeWidth={2} dot={false} isAnimationActive={false} />
					<Line
						dataKey="forecast"
						stroke={SERIES_COLOR}
						strokeWidth={2}
						strokeDasharray={DASH}
						dot={false}
						isAnimationActive={false}
					/>
					<ChartTooltip
						isAnimationActive={false}
						content={({ active, payload, label }) => {
							if (!active || !payload?.length) return null;
							const row = payload[0]?.payload as Row | undefined;
							return (
								<div className="grid min-w-[10rem] gap-1 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
									<div className="font-medium">{formatLongDate(String(label))}</div>
									{row?.observed !== undefined ? (
										<div>
											<span className="font-semibold">{round(row.observed)}</span>{" "}
											<span className="text-muted-foreground">{tl("observé", "observed")}</span>
										</div>
									) : (
										<>
											<div>
												<span className="font-semibold">{round(row?.forecast)}</span>{" "}
												<span className="text-muted-foreground">{tl("prévu", "forecast")}</span>
											</div>
											<div className="text-muted-foreground">
												{tl("intervalle", "interval")} {round(row?.band?.[0])} – {round(row?.band?.[1])}
											</div>
										</>
									)}
								</div>
							);
						}}
					/>
				</ComposedChart>
			</ChartContainer>
			<p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
				<span className="inline-flex items-center gap-1.5">
					<svg width="18" height="6" aria-hidden="true">
						<line x1="0" y1="3" x2="18" y2="3" stroke={SERIES_COLOR} strokeWidth="2" />
					</svg>
					{tl("Observé", "Observed")}
				</span>
				<span className="inline-flex items-center gap-1.5">
					<svg width="18" height="6" aria-hidden="true">
						<line x1="0" y1="3" x2="18" y2="3" stroke={SERIES_COLOR} strokeWidth="2" strokeDasharray="5 3" />
					</svg>
					{tl("Prévision", "Forecast")}
				</span>
				<span className="inline-flex items-center gap-1.5">
					<span
						aria-hidden="true"
						className="inline-block h-2.5 w-4 rounded-sm"
						style={{ background: SERIES_COLOR, opacity: LEGEND_BAND_OPACITY }}
					/>
					{tl("Intervalle à 80 %", "80% interval")}
				</span>
			</p>
			<details className="text-xs">
				<summary className="cursor-pointer text-muted-foreground">{tl("Voir les valeurs", "Show Values")}</summary>
				<table className="mt-2 w-full text-left">
					<thead>
						<tr className="text-muted-foreground">
							<th className="font-normal">{tl("Date", "Date")}</th>
							<th className="font-normal">{tl("Prévision", "Forecast")}</th>
							<th className="font-normal">{tl("Bas", "Low")}</th>
							<th className="font-normal">{tl("Haut", "High")}</th>
						</tr>
					</thead>
					<tbody>
						{data.points
							.filter((_, i) => (i + 1) % WEEK === 0 || i === data.points.length - 1)
							.map((point) => (
								<tr key={point.date}>
									<td>{formatLongDate(point.date)}</td>
									<td>{round(point.value)}</td>
									<td>{round(point.low)}</td>
									<td>{round(point.high)}</td>
								</tr>
							))}
					</tbody>
				</table>
			</details>
		</figure>
	);
}
