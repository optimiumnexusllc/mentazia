import { tl } from "@workspace/i18n";
import { percent } from "./format";

const PERCENT = 100;

/**
 * Share of voice as horizontal bars on one 0–100 % scale. The highlighted
 * company is also marked in words, so it never rests on color alone.
 */
export function ShareBars({
	rows,
	accent,
}: {
	rows: { name: string; share: number; highlight: boolean }[];
	accent?: string;
}) {
	return (
		<table className="w-full text-sm">
			<caption className="sr-only">{tl("Part de voix", "Share of voice")}</caption>
			<tbody>
				{rows.map((row) => (
					<tr key={row.name}>
						<th scope="row" className="w-40 py-1 pr-3 text-left font-normal">
							<span className={row.highlight ? "font-semibold" : undefined}>{row.name}</span>
							{row.highlight && <span className="sr-only">{tl(" (le prospect)", " (the prospect)")}</span>}
						</th>
						<td className="py-1">
							<div className="h-3 w-full rounded-r bg-muted/50">
								<div
									className={
										row.highlight && !accent ? "h-full rounded-r bg-primary" : "h-full rounded-r bg-muted-foreground/40"
									}
									style={{
										width: `${Math.max(row.share > 0 ? 1 : 0, Math.round(row.share * PERCENT))}%`,
										...(row.highlight && accent ? { backgroundColor: accent } : {}),
									}}
								/>
							</div>
						</td>
						<td className="w-14 py-1 pl-3 text-right tabular-nums">{percent(row.share)}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}
