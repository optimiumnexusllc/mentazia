/**
 * A case study as figures: each measure with its before and after values on one scale, the 95% range drawn
 * around each, then the weekly trend, the actions and where every number comes from. Shared by the public page,
 * the brand's page and the admin preview, so all three show exactly the frozen figures.
 */

import { getModelMeta } from "@workspace/config/models";
import {
	type CaseStudyData,
	type CaseStudyMetric,
	formatChange,
	formatDay,
	formatInterval,
	formatValue,
	type Locale,
	UNIT_NOTE,
} from "@workspace/lib/proof/case-study";
import { cn } from "@workspace/ui/lib/utils";
import { useId, useState } from "react";

const tr = (locale: Locale, fr: string, en: string) => (locale === "fr" ? fr : en);

function scaleMax(metric: CaseStudyMetric): number {
	if (metric.unit === "percent")
		return Math.min(
			1,
			Math.max(metric.interval?.after.high ?? 0, metric.interval?.before.high ?? 0, metric.before, metric.after) *
				1.15 || 1,
		);
	return Math.max(metric.before, metric.after) * 1.15 || 1;
}

/** Before and after on one horizontal scale; for rates, the 95% range as a band behind each value. */
function RangeStrip({ metric, locale }: { metric: CaseStudyMetric; locale: Locale }) {
	const max = scaleMax(metric);
	const at = (value: number) => `${Math.min(100, Math.max(0, (value / max) * 100))}%`;
	const rows = [
		{ key: "before" as const, label: tr(locale, "Avant", "Before"), tone: "bg-slate-400", band: "bg-slate-200" },
		{ key: "after" as const, label: tr(locale, "Après", "After"), tone: "bg-indigo-700", band: "bg-indigo-100" },
	];
	return (
		<div className="space-y-2" aria-hidden>
			{rows.map((row) => {
				const interval = metric.interval?.[row.key];
				return (
					<div key={row.key} className="grid grid-cols-[3.5rem_1fr] items-center gap-3 text-xs text-slate-600">
						<span>{row.label}</span>
						<div className="relative h-4 rounded-sm bg-slate-50 ring-1 ring-slate-200 ring-inset">
							{interval ? (
								<span
									className={cn("absolute inset-y-0.5 rounded-sm", row.band)}
									style={{ left: at(interval.low), width: `calc(${at(interval.high)} - ${at(interval.low)})` }}
								/>
							) : null}
							<span
								className={cn("absolute top-0 h-4 w-1 -translate-x-1/2 rounded-sm", row.tone)}
								style={{ left: at(metric[row.key]) }}
							/>
						</div>
					</div>
				);
			})}
		</div>
	);
}

function significanceNote(metric: CaseStudyMetric, locale: Locale): string | null {
	if (metric.pValue === undefined || metric.pValue === null) return null;
	return metric.pValue < 0.05
		? tr(
				locale,
				"Écart au-delà de la variation naturelle des réponses (95 %).",
				"Change beyond the natural variation of answers (95%).",
			)
		: tr(
				locale,
				"Écart dans la marge de variation des réponses : à confirmer.",
				"Change within the answers’ margin of variation: to be confirmed.",
			);
}

function MetricRow({ metric, locale }: { metric: CaseStudyMetric; locale: Locale }) {
	const unit = UNIT_NOTE[metric.unit][locale];
	const before = formatInterval(metric, "before", locale);
	const after = formatInterval(metric, "after", locale);
	const note = significanceNote(metric, locale);
	return (
		<li className="grid gap-4 border-t border-slate-200 py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] md:gap-10">
			<div>
				<h3 className="text-base font-semibold text-slate-900">{metric.label[locale]}</h3>
				<p className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
					<span className="text-lg tabular-nums text-slate-500 line-through decoration-slate-300 decoration-1">
						<span className="sr-only">{tr(locale, "Avant : ", "Before: ")}</span>
						{formatValue(metric, metric.before, locale)}
					</span>
					<span className="text-3xl font-bold tabular-nums tracking-tight text-slate-900">
						<span className="sr-only">{tr(locale, "Après : ", "After: ")}</span>
						{formatValue(metric, metric.after, locale)}
					</span>
					<span className="text-sm font-medium tabular-nums text-indigo-800">{formatChange(metric, locale)}</span>
					{unit ? <span className="text-sm text-slate-500">{unit}</span> : null}
				</p>
				{before && after ? (
					<p className="mt-1 text-xs text-slate-500">
						{tr(
							locale,
							`Intervalle de confiance à 95 % : ${before} avant, ${after} après.`,
							`95% confidence interval: ${before} before, ${after} after.`,
						)}
					</p>
				) : null}
				{note ? <p className="mt-1 text-xs text-slate-600">{note}</p> : null}
			</div>
			<div className="space-y-2">
				<RangeStrip metric={metric} locale={locale} />
				<p className="text-xs leading-relaxed text-slate-500">
					{metric.source[locale]}{" "}
					{tr(
						locale,
						`Base : ${metric.sample.before} puis ${metric.sample.after}.`,
						`Base: ${metric.sample.before} then ${metric.sample.after}.`,
					)}
				</p>
			</div>
		</li>
	);
}

const CHART = { width: 640, height: 220, left: 40, right: 12, top: 12, bottom: 28 };

/** Weekly visibility with its 95% band; one series, so no legend; hover or focus a week for its numbers. */
function WeeklyChart({ data, locale }: { data: CaseStudyData; locale: Locale }) {
	const titleId = useId();
	const [active, setActive] = useState<number | null>(null);
	if (data.weekly.length < 2) return null;
	const times = data.weekly.map((point) => new Date(`${point.week}T00:00:00Z`).getTime());
	const t0 = Math.min(...times);
	const t1 = Math.max(...times);
	const max = Math.min(1, Math.max(0.1, ...data.weekly.map((point) => point.high)) * 1.1);
	const innerW = CHART.width - CHART.left - CHART.right;
	const innerH = CHART.height - CHART.top - CHART.bottom;
	const x = (time: number) => CHART.left + ((time - t0) / Math.max(1, t1 - t0)) * innerW;
	const y = (value: number) => CHART.top + innerH - (value / max) * innerH;
	const line = data.weekly
		.map((point, index) => `${index === 0 ? "M" : "L"}${x(times[index] ?? t0)},${y(point.visibility)}`)
		.join(" ");
	const band = [
		...data.weekly.map((point, index) => `${index === 0 ? "M" : "L"}${x(times[index] ?? t0)},${y(point.high)}`),
		...[...data.weekly]
			.reverse()
			.map((point, index) => `L${x(times[data.weekly.length - 1 - index] ?? t0)},${y(point.low)}`),
		"Z",
	].join(" ");
	const pivot = new Date(`${data.periods.pivot}T00:00:00Z`).getTime();
	const ticks = [0, max / 2, max];
	const pct = (value: number) => `${Math.round(value * 100)}${locale === "fr" ? " %" : "%"}`;
	const current = active === null ? null : data.weekly[active];
	return (
		<figure className="space-y-3">
			<figcaption id={titleId} className="text-sm font-semibold text-slate-900">
				{tr(locale, "Visibilité par semaine", "Weekly Visibility")}
				<span className="ml-2 font-normal text-slate-500">
					{tr(locale, "bande : intervalle de confiance à 95 %", "band: 95% confidence interval")}
				</span>
			</figcaption>
			<div className="relative">
				<svg
					viewBox={`0 0 ${CHART.width} ${CHART.height}`}
					className="w-full"
					role="img"
					aria-labelledby={titleId}
					onPointerMove={(event) => {
						const box = event.currentTarget.getBoundingClientRect();
						const time =
							t0 + ((((event.clientX - box.left) / box.width) * CHART.width - CHART.left) / innerW) * (t1 - t0);
						const nearest = times.reduce(
							(best, value, index) => (Math.abs(value - time) < Math.abs((times[best] ?? 0) - time) ? index : best),
							0,
						);
						setActive(nearest);
					}}
					onPointerLeave={() => setActive(null)}
				>
					<title>
						{tr(locale, "Visibilité par semaine, avec la première action", "Weekly visibility, with the first action")}
					</title>
					{ticks.map((tick) => (
						<g key={tick}>
							<line
								x1={CHART.left}
								x2={CHART.width - CHART.right}
								y1={y(tick)}
								y2={y(tick)}
								stroke="#e2e8f0"
								strokeWidth={1}
							/>
							<text x={CHART.left - 6} y={y(tick) + 3} textAnchor="end" fontSize={10} fill="#64748b">
								{pct(tick)}
							</text>
						</g>
					))}
					<path d={band} fill="#e0e7ff" />
					{pivot >= t0 && pivot <= t1 ? (
						<g>
							<line
								x1={x(pivot)}
								x2={x(pivot)}
								y1={CHART.top}
								y2={CHART.top + innerH}
								stroke="#64748b"
								strokeWidth={1.5}
								strokeDasharray="6 4"
							/>
							<text x={x(pivot) + 5} y={CHART.top + 10} fontSize={10} fill="#475569">
								{tr(locale, "Première action", "First action")}
							</text>
						</g>
					) : null}
					<path d={line} fill="none" stroke="#4338ca" strokeWidth={2} strokeLinejoin="round" />
					{data.weekly.map((point, index) => (
						<circle
							key={point.week}
							cx={x(times[index] ?? t0)}
							cy={y(point.visibility)}
							r={active === index ? 6 : 4}
							fill="#4338ca"
							stroke="#ffffff"
							strokeWidth={2}
						/>
					))}

					<text x={CHART.left} y={CHART.height - 8} fontSize={10} fill="#64748b">
						{formatDay(data.weekly[0]?.week ?? "", locale)}
					</text>
					<text x={CHART.width - CHART.right} y={CHART.height - 8} fontSize={10} fill="#64748b" textAnchor="end">
						{formatDay(data.weekly.at(-1)?.week ?? "", locale)}
					</text>
				</svg>
				{current ? (
					<div className="pointer-events-none absolute top-0 right-0 rounded-md bg-white px-3 py-2 text-xs shadow ring-1 ring-slate-200">
						<p className="font-medium text-slate-900">
							{tr(
								locale,
								`Semaine du ${formatDay(current.week, locale)}`,
								`Week of ${formatDay(current.week, locale)}`,
							)}
						</p>
						<p className="tabular-nums text-slate-700">
							{pct(current.visibility)} ({pct(current.low)} – {pct(current.high)}), {current.runs}{" "}
							{tr(locale, "réponses", "answers")}
						</p>
					</div>
				) : null}
			</div>
			<details className="text-sm">
				<summary className="cursor-pointer text-slate-600">
					{tr(locale, "Voir les chiffres en tableau", "Show the figures as a table")}
				</summary>
				<table className="mt-2 w-full text-left text-xs tabular-nums">
					<thead>
						<tr className="text-slate-500">
							<th className="py-1 font-medium">{tr(locale, "Semaine", "Week")}</th>
							<th className="py-1 font-medium">{tr(locale, "Visibilité", "Visibility")}</th>
							<th className="py-1 font-medium">{tr(locale, "Intervalle à 95 %", "95% Interval")}</th>
							<th className="py-1 font-medium">{tr(locale, "Réponses", "Answers")}</th>
						</tr>
					</thead>
					<tbody>
						{data.weekly.map((point) => (
							<tr key={point.week} className="border-t border-slate-100">
								<td className="py-1">{formatDay(point.week, locale)}</td>
								<td className="py-1">{pct(point.visibility)}</td>
								<td className="py-1">
									{pct(point.low)} – {pct(point.high)}
								</td>
								<td className="py-1">{point.runs}</td>
							</tr>
						))}
					</tbody>
				</table>
			</details>
		</figure>
	);
}

export function CaseStudyPeriods({ data, locale }: { data: CaseStudyData; locale: Locale }) {
	const span = (period: { from: string; to: string }) =>
		`${formatDay(period.from, locale)} – ${formatDay(period.to, locale)}`;
	return (
		<dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
			<div>
				<dt className="text-slate-500">{tr(locale, "Période avant", "Before Period")}</dt>
				<dd className="text-slate-900">{span(data.periods.before)}</dd>
			</div>
			<div>
				<dt className="text-slate-500">{tr(locale, "Première action", "First Action")}</dt>
				<dd className="text-slate-900">{formatDay(data.periods.pivot, locale)}</dd>
			</div>
			<div>
				<dt className="text-slate-500">{tr(locale, "Période après", "After Period")}</dt>
				<dd className="text-slate-900">{span(data.periods.after)}</dd>
			</div>
		</dl>
	);
}

export function CaseStudyView({ data, locale }: { data: CaseStudyData; locale: Locale }) {
	const engines = data.engines.map((model) => getModelMeta(model).label);
	const excluded = data.excludedEngines.map((model) => getModelMeta(model).label);
	return (
		<div className="space-y-10">
			<div className="space-y-2 text-lg leading-relaxed text-slate-800">
				{data.summary.map((line) => (
					<p key={line.fr}>{line[locale]}</p>
				))}
			</div>
			{data.sufficient ? (
				<>
					<ul className="border-b border-slate-200">
						{data.metrics.map((metric) => (
							<MetricRow key={metric.key} metric={metric} locale={locale} />
						))}
					</ul>
					<WeeklyChart data={data} locale={locale} />
				</>
			) : (
				<div className="rounded-lg border border-amber-300 bg-amber-50 p-5 text-amber-950" role="note">
					<p className="font-semibold">{tr(locale, "Données encore insuffisantes", "Not Enough Data Yet")}</p>
					<ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
						{data.insufficientReasons.map((reason) => (
							<li key={reason.fr}>{reason[locale]}</li>
						))}
					</ul>
				</div>
			)}
			{data.actions.length > 0 ? (
				<section className="space-y-3">
					<h2 className="text-lg font-semibold text-slate-900">
						{tr(locale, "Actions appliquées", "Applied Actions")}
					</h2>
					<ol className="space-y-2 border-l-2 border-indigo-200 pl-5">
						{data.actions.map((action, index) => (
							<li key={`${action.date}-${index}`} className="text-sm">
								<time dateTime={action.date} className="block text-slate-500">
									{formatDay(action.date, locale)}
								</time>
								<span className="text-slate-900">{action.title[locale]}</span>
							</li>
						))}
					</ol>
				</section>
			) : null}
			<section className="space-y-2 text-sm text-slate-600">
				<h2 className="text-lg font-semibold text-slate-900">{tr(locale, "Méthode", "Method")}</h2>
				<p>
					{tr(locale, "Moteurs comparés : ", "Engines compared: ")}
					{engines.join(", ") || tr(locale, "aucun", "none")}.
					{excluded.length > 0
						? tr(
								locale,
								` Exclus car suivis sur une seule des deux périodes : ${excluded.join(", ")}.`,
								` Left out as tracked in only one of the two periods: ${excluded.join(", ")}.`,
							)
						: ""}
				</p>
				{data.prompts !== undefined ? (
					<p>
						{tr(
							locale,
							`Comparaison sur les ${data.prompts} questions suivies relevées sur les deux périodes. Les réponses à une même question se ressemblent : l’intervalle et le test d’écart sont calculés question par question (test apparié), pour ne pas surestimer la certitude.`,
							`Compared on the ${data.prompts} tracked questions read in both periods. Answers to the same question are alike: the interval and the test of the change are computed question by question (paired test), so as not to overstate certainty.`,
						)}
					</p>
				) : null}
				<p>
					{tr(
						locale,
						`Chiffres figés le ${formatDay(data.generatedAt.slice(0, 10), locale)} à partir des relevés de Mentazia ; aucun chiffre n’est estimé ni arrondi à l’avantage de la marque.`,
						`Figures frozen on ${formatDay(data.generatedAt.slice(0, 10), locale)} from Mentazia’s readings; no figure is estimated or rounded in the brand’s favor.`,
					)}
				</p>
			</section>
		</div>
	);
}
