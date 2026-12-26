/**
 * Where the brand stands: one plain sentence, the 30/60/90-day route with what
 * is done in each stretch, and the two actions that act on the whole kit.
 */

import { IconDownload, IconRefresh } from "@tabler/icons-react";
import { getLocale, tl } from "@workspace/i18n";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { useClientReadOnly } from "@/hooks/use-organizations";
import type { ReadyKit } from "./types";
import { horizonLabel } from "./types";

const PERCENT = 100;
const DONE = new Set(["done", "ok"]);

function Stretch({ kit, horizon }: { kit: ReadyKit; horizon: number }) {
	const items = kit.items.filter(
		(item) => item.horizon === horizon && item.status !== "dismissed" && item.state !== "unknown",
	);
	const done = items.filter((item) => DONE.has(item.status)).length;
	const share = items.length ? Math.round((done / items.length) * PERCENT) : 0;
	return (
		<li className="flex-1 space-y-2">
			<div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
				<div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
			</div>
			<p className="text-sm">
				<span className="font-medium">{horizonLabel(horizon)}</span>
				<span className="text-muted-foreground">
					{" — "}
					{tl(`${done} sur ${items.length} faites`, `${done} of ${items.length} done`)}
				</span>
			</p>
		</li>
	);
}

export function KitSummary({
	kit,
	brandId,
	refreshing,
	onRefresh,
}: {
	kit: ReadyKit;
	brandId: string;
	refreshing: boolean;
	onRefresh: () => void;
}) {
	const { headline, counts } = kit;
	const readOnly = useClientReadOnly();
	const gapSentence =
		headline.contested > 0
			? tl(
					`Les IA vous oublient sur ${headline.percent} % des questions où elles citent un concurrent (${headline.gaps} sur ${headline.contested}).`,
					`AI leaves you out of ${headline.percent}% of the questions where it names a competitor (${headline.gaps} of ${headline.contested}).`,
				)
			: tl(
					"Pas encore assez de réponses où vos concurrents sont cités pour mesurer l’écart.",
					"Not enough answers naming your competitors yet to measure the gap.",
				);
	const evaluated = kit.evaluatedAt
		? new Date(kit.evaluatedAt).toLocaleDateString(getLocale() === "en" ? "en-GB" : "fr-FR", {
				day: "numeric",
				month: "long",
				year: "numeric",
			})
		: "";
	return (
		<section aria-labelledby="kit-summary-title" className="space-y-5 rounded-lg border bg-card p-5">
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div className="max-w-2xl space-y-2">
					<h2 id="kit-summary-title" className="text-xl font-semibold text-balance">
						{tl(`Votre plan est accompli à ${kit.progress} %.`, `Your plan is ${kit.progress}% complete.`)}
					</h2>
					<p className="text-muted-foreground">{gapSentence}</p>
					<p className="text-sm text-muted-foreground">
						{tl(
							`${counts.open} action(s) à faire, ${counts.done} faite(s), ${counts.inPlace} déjà en place. Analyse du ${evaluated}, ${kit.pagesScanned} page(s) du site lue(s).`,
							`${counts.open} action(s) to do, ${counts.done} done, ${counts.inPlace} already in place. Analysis of ${evaluated}, ${kit.pagesScanned} site page(s) read.`,
						)}
					</p>
				</div>
				<div className="flex flex-wrap gap-2">
					<a
						href={`/api/kit/${encodeURIComponent(brandId)}?lang=${kit.marketLanguage}`}
						download
						className={buttonVariants()}
					>
						<IconDownload aria-hidden />
						{tl("Télécharger le kit (ZIP)", "Download the Kit (ZIP)")}
					</a>
					<Button variant="outline" onClick={onRefresh} disabled={refreshing || readOnly}>
						<IconRefresh aria-hidden className={refreshing ? "animate-spin motion-reduce:animate-none" : undefined} />
						{refreshing ? tl("Analyse en cours…", "Analyzing…") : tl("Relancer l’analyse", "Run Analysis Again")}
					</Button>
				</div>
			</div>
			<ol className="flex flex-col gap-4 sm:flex-row" aria-label={tl("Avancement par période", "Progress by period")}>
				{kit.horizons.map((horizon) => (
					<Stretch key={horizon} kit={kit} horizon={horizon} />
				))}
			</ol>
		</section>
	);
}
