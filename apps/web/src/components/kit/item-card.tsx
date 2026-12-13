/**
 * One recommendation of the plan as a checklist line: the finding from the
 * brand's data, why it matters, what to do, the assets ready for it, and once
 * done, how visibility moved on the questions it targets.
 */

import { IconChevronDown, IconLifebuoy, IconLock, IconRefresh } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Checkbox } from "@workspace/ui/components/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@workspace/ui/components/collapsible";
import { useState } from "react";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { delegateKitItemFn, regenerateKitItemFn, setKitItemStatusFn } from "@/server/kit-fn";
import { AssetRow } from "./asset-row";
import type { KitAsset, KitItem } from "./types";

function EffectLine({ effect }: { effect: NonNullable<KitItem["effect"]> }) {
	if (effect.state === "too-early") {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					`Fait il y a ${effect.daysSince} jour(s) : l’effet se mesure après une semaine.`,
					`Done ${effect.daysSince} day(s) ago: the effect is measured after a week.`,
				)}
			</p>
		);
	}
	if (effect.state === "no-data" || effect.delta === null) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl("Pas encore assez de réponses pour comparer.", "Not enough answers yet to compare.")}
			</p>
		);
	}
	const sign = effect.delta > 0 ? "+" : "";
	return (
		<p className="text-sm">
			{tl(
				`Visibilité sur ces questions : ${effect.before} % avant, ${effect.after} % depuis (${sign}${effect.delta} points).`,
				`Visibility on these questions: ${effect.before}% before, ${effect.after}% since (${sign}${effect.delta} points).`,
			)}
		</p>
	);
}

const DONE = new Set(["done", "ok"]);

export function ItemCard({
	item,
	assets,
	brandId,
	titles,
	onChanged,
	defaultOpen = false,
}: {
	item: KitItem;
	assets: KitAsset[];
	brandId: string;
	/** Titles of the other items, to name what this one waits for. */
	titles: Map<string, string>;
	onChanged: () => Promise<void>;
	defaultOpen?: boolean;
}) {
	const [open, setOpen] = useState(defaultOpen);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const done = DONE.has(item.status);
	const inPlace = item.status === "ok";
	const checkboxId = `kit-item-${item.id}`;
	const act = async (work: () => Promise<{ ok: boolean; message?: string }>, success?: string) => {
		setBusy(true);
		setNotice(null);
		try {
			const result = await work();
			if (!result.ok) setNotice({ ok: false, text: result.message ?? "" });
			else if (success) setNotice({ ok: true, text: success });
			await onChanged();
		} catch (error) {
			setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
		} finally {
			setBusy(false);
		}
	};
	const toggle = (checked: boolean) =>
		act(() => setKitItemStatusFn({ data: { brandId, key: item.id, status: checked ? "done" : "todo" } }));
	const live = assets.filter((asset) => asset.status !== "dismissed");
	return (
		<li className="rounded-lg border bg-card">
			<Collapsible open={open} onOpenChange={setOpen}>
				<div className="flex items-start gap-3 p-4">
					<Checkbox
						id={checkboxId}
						checked={done}
						disabled={busy || inPlace}
						onCheckedChange={(value) => toggle(value === true)}
						className="mt-1"
						aria-describedby={`${checkboxId}-evidence`}
					/>
					<div className="min-w-0 flex-1 space-y-1">
						<label
							htmlFor={checkboxId}
							className={done ? "font-medium text-muted-foreground line-through" : "font-medium"}
						>
							{item.title}
						</label>
						<p id={`${checkboxId}-evidence`} className="text-sm text-muted-foreground">
							{inPlace
								? tl("Déjà en place d’après vos données.", "Already in place according to your data.")
								: (item.evidence ?? item.condition)}
						</p>
						<div className="flex flex-wrap gap-1.5 pt-1">
							<Badge variant="outline">{item.categoryLabel}</Badge>
							<Badge variant="outline">{tl(`Impact ${item.impactLabel}`, `Impact: ${item.impactLabel}`)}</Badge>
							<Badge variant="outline">{tl(`Effort ${item.effortLabel}`, `Effort: ${item.effortLabel}`)}</Badge>
							{live.length > 0 && (
								<Badge variant="secondary">
									{tl(`${live.length} actif(s) prêt(s)`, `${live.length} asset(s) ready`)}
								</Badge>
							)}
							{item.status === "in_progress" && <Badge variant="secondary">{tl("En cours", "In Progress")}</Badge>}
							{item.state === "unknown" && <Badge variant="outline">{tl("À vérifier", "To Check")}</Badge>}
						</div>
						{item.blockedBy.length > 0 && (
							<p className="flex items-center gap-1 text-sm text-amber-800">
								<IconLock aria-hidden className="size-4" />
								{tl("Après : ", "After: ")}
								{item.blockedBy.map((id) => titles.get(id) ?? id).join(", ")}
							</p>
						)}
						{item.effect && <EffectLine effect={item.effect} />}
					</div>
					<CollapsibleTrigger
						render={<Button variant="ghost" size="sm" />}
						aria-label={open ? tl("Masquer le détail", "Hide details") : tl("Voir le détail", "Show details")}
					>
						<IconChevronDown
							aria-hidden
							className={open ? "rotate-180 transition-transform" : "transition-transform"}
						/>
					</CollapsibleTrigger>
				</div>
				<CollapsibleContent className="space-y-4 border-t px-4 py-4">
					<dl className="grid gap-3 text-sm sm:grid-cols-2">
						<div>
							<dt className="font-medium">{tl("Pourquoi", "Why")}</dt>
							<dd className="text-muted-foreground">{item.why}</dd>
						</div>
						<div>
							<dt className="font-medium">{tl("À faire", "What to Do")}</dt>
							<dd className="text-muted-foreground">{item.action}</dd>
						</div>
						<div>
							<dt className="font-medium">{tl("Délai d’effet", "Time to Effect")}</dt>
							<dd className="text-muted-foreground">{item.delayLabel}</dd>
						</div>
						<div>
							<dt className="font-medium">{tl("Sources", "Sources")}</dt>
							<dd className="text-muted-foreground">
								<ul className="space-y-0.5">
									{item.sources.map((source) => (
										<li key={source.title}>
											{source.url ? (
												<a
													href={source.url}
													target="_blank"
													rel="noreferrer noopener"
													className="underline underline-offset-4"
												>
													{source.title}
												</a>
											) : (
												source.title
											)}
										</li>
									))}
								</ul>
							</dd>
						</div>
					</dl>
					{live.length > 0 && (
						<ul className="space-y-2">
							{live.map((asset) => (
								<AssetRow key={asset.id} asset={asset} brandId={brandId} onChanged={onChanged} />
							))}
						</ul>
					)}
					<div className="flex flex-wrap gap-2">
						<Button
							size="sm"
							variant="outline"
							disabled={busy}
							onClick={() =>
								act(
									() => delegateKitItemFn({ data: { brandId, key: item.id } }),
									tl("Confié à l’équipe de l’Accompagnement GEO.", "Handed to the GEO services team."),
								)
							}
						>
							<IconLifebuoy aria-hidden />
							{tl("Confier à l’Accompagnement GEO", "Hand to GEO Services")}
						</Button>
						<Button
							size="sm"
							variant="ghost"
							disabled={busy}
							onClick={() =>
								act(
									() => regenerateKitItemFn({ data: { brandId, key: item.id } }),
									tl("Actifs régénérés.", "Assets regenerated."),
								)
							}
						>
							<IconRefresh aria-hidden />
							{tl("Régénérer les actifs", "Regenerate Assets")}
						</Button>
						{!done && item.status !== "dismissed" && (
							<Button
								size="sm"
								variant="ghost"
								disabled={busy}
								onClick={() => act(() => setKitItemStatusFn({ data: { brandId, key: item.id, status: "dismissed" } }))}
							>
								{tl("Ne pas faire", "Skip")}
							</Button>
						)}
					</div>
					<NoticeLine notice={notice} />
				</CollapsibleContent>
			</Collapsible>
		</li>
	);
}
