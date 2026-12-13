/**
 * Small inline marks for the demand tables: an estimate's range on a log scale
 * shared by every row, and a share meter. One series each, so one ink (the
 * primary color) on a gray track; the numbers always sit beside them in text.
 */

import { tl } from "@workspace/i18n";
import { formatNumber } from "@/components/search-engines/labels";

const BAR_WIDTH = 140;
const BAR_HEIGHT = 16;
const TRACK_HEIGHT = 4;
const RANGE_HEIGHT = 6;
const DOT_RADIUS = 4;
const RING = 2;
const EDGE = DOT_RADIUS + RING;
const PERCENT = 100;

/** A shared log scale from 0 (log1p) to the largest high of the table. */
export function logScale(max: number): (value: number) => number {
	const top = Math.log1p(Math.max(1, max));
	return (value) => EDGE + (Math.log1p(Math.max(0, value)) / top) * (BAR_WIDTH - 2 * EDGE);
}

export function IntervalBar({
	estimate,
	scale,
}: {
	estimate: { low: number; mid: number; high: number };
	scale: (value: number) => number;
}) {
	const low = scale(estimate.low);
	const high = Math.max(scale(estimate.high), low + 1);
	const mid = scale(estimate.mid);
	const label = tl(
		`Estimation : entre ${formatNumber(estimate.low)} et ${formatNumber(estimate.high)} par mois, ${formatNumber(estimate.mid)} au centre (échelle logarithmique).`,
		`Estimate: between ${formatNumber(estimate.low)} and ${formatNumber(estimate.high)} a month, ${formatNumber(estimate.mid)} at the center (log scale).`,
	);
	const center = BAR_HEIGHT / 2;
	return (
		<svg width={BAR_WIDTH} height={BAR_HEIGHT} role="img" aria-label={label} className="shrink-0 text-primary">
			<title>{label}</title>
			<rect
				x={0}
				y={center - TRACK_HEIGHT / 2}
				width={BAR_WIDTH}
				height={TRACK_HEIGHT}
				rx={TRACK_HEIGHT / 2}
				className="fill-muted"
			/>
			<rect
				x={low}
				y={center - RANGE_HEIGHT / 2}
				width={high - low}
				height={RANGE_HEIGHT}
				rx={RANGE_HEIGHT / 2}
				fill="currentColor"
				opacity={0.35}
			/>
			<circle cx={mid} cy={center} r={DOT_RADIUS} fill="currentColor" stroke="white" strokeWidth={RING} />
		</svg>
	);
}

const METER_WIDTH = 64;
const METER_HEIGHT = 6;

export function ShareMeter({ share, label }: { share: number | null; label: string }) {
	if (share === null) return <span className="text-muted-foreground">—</span>;
	const bounded = Math.min(1, Math.max(0, share));
	const text = `${Math.round(bounded * PERCENT)} %`;
	return (
		<span className="inline-flex items-center gap-2">
			<svg width={METER_WIDTH} height={METER_HEIGHT} aria-hidden="true" className="text-primary">
				<rect width={METER_WIDTH} height={METER_HEIGHT} rx={METER_HEIGHT / 2} className="fill-muted" />
				{bounded > 0 && (
					<rect
						width={Math.max(METER_HEIGHT, bounded * METER_WIDTH)}
						height={METER_HEIGHT}
						rx={METER_HEIGHT / 2}
						fill="currentColor"
					/>
				)}
			</svg>
			<span className="tabular-nums">
				<span className="sr-only">{label} : </span>
				{text}
			</span>
		</span>
	);
}
