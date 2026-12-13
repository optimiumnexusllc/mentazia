import { tl } from "@workspace/i18n";
import { percent, shortDate } from "./format";

const WIDTH = 112;
const HEIGHT = 28;
const PAD = 3;
const DAY_MS = 86_400_000;

interface Point {
	x: number;
	y: number;
	value: number;
	date: string;
}

function points(values: readonly (number | null)[], start: string): Point[] {
	const step = values.length > 1 ? (WIDTH - PAD * 2) / (values.length - 1) : 0;
	const origin = Date.parse(start);
	return values.flatMap((value, i) =>
		value === null
			? []
			: [
					{
						x: PAD + i * step,
						y: PAD + (1 - value) * (HEIGHT - PAD * 2),
						value,
						date: new Date(origin + i * DAY_MS).toISOString(),
					},
				],
	);
}

/** Splits the line at days without answers, so a gap reads as a gap and not as a slope. */
function segments(values: readonly (number | null)[], all: Point[]): Point[][] {
	const runs: Point[][] = [];
	let current: Point[] = [];
	let cursor = 0;
	values.forEach((value) => {
		if (value === null) {
			if (current.length > 0) runs.push(current);
			current = [];
			return;
		}
		current.push(all[cursor]);
		cursor += 1;
	});
	if (current.length > 0) runs.push(current);
	return runs;
}

/**
 * Daily visibility over four weeks, on a fixed 0–100 % scale so brands compare
 * row to row. One series: no legend; each day carries its value on hover.
 */
export function Sparkline({
	values,
	start,
	label,
}: {
	values: readonly (number | null)[];
	start: string;
	label: string;
}) {
	const all = points(values, start);
	if (all.length === 0) {
		return <span className="text-xs text-muted-foreground">{tl("pas de réponse", "no answers")}</span>;
	}
	const last = all[all.length - 1];
	return (
		<svg
			width={WIDTH}
			height={HEIGHT}
			viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
			role="img"
			aria-label={tl(
				`${label} : visibilité jour par jour sur 28 jours, dernière valeur ${percent(last.value)}`,
				`${label}: daily visibility over 28 days, latest ${percent(last.value)}`,
			)}
			className="overflow-visible text-primary"
		>
			<line x1={0} x2={WIDTH} y1={HEIGHT - PAD} y2={HEIGHT - PAD} className="stroke-border" strokeWidth={1} />
			{segments(values, all).map((run) =>
				run.length === 1 ? (
					<circle key={run[0].date} cx={run[0].x} cy={run[0].y} r={1.5} className="fill-current" />
				) : (
					<polyline
						key={run[0].date}
						points={run.map((point) => `${point.x},${point.y}`).join(" ")}
						fill="none"
						stroke="currentColor"
						strokeWidth={2}
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				),
			)}
			<circle cx={last.x} cy={last.y} r={2.5} className="fill-current" />
			{all.map((point) => (
				<rect
					key={point.date}
					x={point.x - 2}
					y={0}
					width={4}
					height={HEIGHT}
					fill="transparent"
					className="hover:fill-primary/10"
				>
					<title>{`${shortDate(point.date)} : ${percent(point.value)}`}</title>
				</rect>
			))}
		</svg>
	);
}
