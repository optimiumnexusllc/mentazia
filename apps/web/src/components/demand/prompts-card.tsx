/** Prompts proposed for tracking, ranked by priority, with filters and one-click tracking. */

import { IconPlus, IconX } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useMemo, useState } from "react";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import type { DemandPage } from "@/server/demand-core";
import { addDemandPromptFn, dismissDemandPromptsFn } from "@/server/demand-fn";
import {
	CONFIDENCE_STYLES,
	confidenceLabel,
	INTENT_ORDER,
	intentLabel,
	ORIGIN_ORDER,
	originLabel,
	rangeText,
	STAGE_ORDER,
	stageLabel,
} from "./labels";

type Proposed = DemandPage["prompts"][number];
const ALL = "all";
const PERCENT = 100;

interface Filters {
	stage: string;
	intent: string;
	origin: string;
	search: string;
}

function matches(prompt: Proposed, filters: Filters): boolean {
	const text = filters.search.trim().toLowerCase();
	return (
		(filters.stage === ALL || prompt.stage === filters.stage) &&
		(filters.intent === ALL || prompt.intent === filters.intent) &&
		(filters.origin === ALL || prompt.origins.includes(filters.origin)) &&
		(text === "" || prompt.prompt.toLowerCase().includes(text) || prompt.query.toLowerCase().includes(text))
	);
}

function FilterSelect({
	id,
	label,
	value,
	options,
	labelOf,
	onChange,
}: {
	id: string;
	label: string;
	value: string;
	options: readonly string[];
	labelOf: (value: string) => string;
	onChange: (value: string) => void;
}) {
	return (
		<div className="space-y-1">
			<Label htmlFor={id}>{label}</Label>
			<Select value={value} onValueChange={(next) => onChange(next ?? ALL)}>
				<SelectTrigger id={id} className="w-48">
					<SelectValue>
						{(selected: string | null) => (selected && selected !== ALL ? labelOf(selected) : tl("Tous", "All"))}
					</SelectValue>
				</SelectTrigger>
				<SelectContent>
					<SelectItem value={ALL}>{tl("Tous", "All")}</SelectItem>
					{options.map((option) => (
						<SelectItem key={option} value={option}>
							{labelOf(option)}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}

function scoreTitle(prompt: Proposed): string {
	const { volume, intent, gap, ease } = prompt.factors;
	const pct = (value: number) => `${Math.round(value * PERCENT)} %`;
	return tl(
		`Volume ${pct(volume)} × intention ${pct(intent)} × écart de visibilité ${pct(gap)} × facilité ${pct(ease)}`,
		`Volume ${pct(volume)} × intent ${pct(intent)} × visibility gap ${pct(gap)} × ease ${pct(ease)}`,
	);
}

function PromptRow({
	brandId,
	prompt,
	onChanged,
}: {
	brandId: string;
	prompt: Proposed;
	onChanged: () => Promise<void>;
}) {
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const run = async (action: () => Promise<{ ok: boolean; message?: string }>) => {
		setBusy(true);
		setNotice(null);
		try {
			const result = await action();
			if (result.ok) await onChanged();
			else setNotice({ ok: false, text: result.message ?? "" });
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	const add = () => run(() => addDemandPromptFn({ data: { brandId, id: prompt.id } }));
	const dismiss = () =>
		run(async () => {
			await dismissDemandPromptsFn({ data: { brandId, ids: [prompt.id] } });
			return { ok: true };
		});
	return (
		<TableRow>
			<TableCell className="max-w-96 whitespace-normal align-top">
				<p className="font-medium">{prompt.prompt}</p>
				<p className="text-xs text-muted-foreground">
					{prompt.origins.map(originLabel).join(" · ")}
					{prompt.query !== prompt.prompt && <> : « {prompt.query} »</>}
				</p>
				{prompt.competitors.length > 0 && (
					<p className="text-xs text-rose-800">
						{tl("Concurrents présents :", "Competitors present:")} {prompt.competitors.join(", ")}
					</p>
				)}
				<NoticeLine notice={notice} />
			</TableCell>
			<TableCell className="align-top text-sm">
				<p>{stageLabel(prompt.stage)}</p>
				<p className="text-xs text-muted-foreground">{intentLabel(prompt.intent)}</p>
			</TableCell>
			<TableCell className="align-top text-sm">
				{prompt.estimate ? (
					<>
						<p className="tabular-nums">{rangeText(prompt.estimate)}</p>
						<span className={`rounded px-1.5 py-0.5 text-xs ${CONFIDENCE_STYLES[prompt.estimate.confidence] ?? ""}`}>
							{confidenceLabel(prompt.estimate.confidence)}
						</span>
					</>
				) : (
					<span className="text-muted-foreground">{tl("Inconnue", "Unknown")}</span>
				)}
			</TableCell>
			<TableCell className="align-top">
				<span className="font-semibold tabular-nums" title={scoreTitle(prompt)}>
					{Math.round(prompt.score)}
				</span>
				<span className="sr-only">{scoreTitle(prompt)}</span>
			</TableCell>
			<TableCell className="align-top">
				<div className="flex gap-1">
					<Button size="sm" onClick={add} disabled={busy}>
						<IconPlus />
						{tl("Suivre", "Track")}
					</Button>
					<Button size="sm" variant="ghost" onClick={dismiss} disabled={busy} aria-label={tl("Écarter", "Dismiss")}>
						<IconX />
					</Button>
				</div>
			</TableCell>
		</TableRow>
	);
}

export function PromptsCard({
	brandId,
	prompts,
	onChanged,
}: {
	brandId: string;
	prompts: Proposed[];
	onChanged: () => Promise<void>;
}) {
	const [filters, setFilters] = useState<Filters>({ stage: ALL, intent: ALL, origin: ALL, search: "" });
	const set = (key: keyof Filters) => (value: string) => setFilters((current) => ({ ...current, [key]: value }));
	const shown = useMemo(() => prompts.filter((prompt) => matches(prompt, filters)), [prompts, filters]);
	const origins = ORIGIN_ORDER.filter((origin) => prompts.some((prompt) => prompt.origins.includes(origin)));
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					{tl("Prompts à suivre", "Prompts to Track")}
					<Badge variant="outline">{tl("Estimation", "Estimate")}</Badge>
				</CardTitle>
				<CardDescription>
					{tl(
						"Des questions que vous ne suivez pas encore, trouvées dans vos recherches Search Console et Bing, les « Autres questions posées » et suggestions de Google, les questions où les AI Overviews citent vos concurrents, et des reformulations de vos sujets. Priorité sur 100 : volume estimé × intention d’achat × écart de visibilité × facilité. Chaque ajout compte dans la limite de prompts de votre offre.",
						"Questions you don’t track yet, found in your Search Console and Bing searches, Google’s People Also Ask and suggestions, the questions where AI Overviews cite your competitors, and rewordings of your topics. Priority out of 100: estimated volume × buying intent × visibility gap × ease. Each one you add counts toward your plan’s prompt limit.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="flex flex-wrap items-end gap-3">
					<div className="space-y-1">
						<Label htmlFor="demand-search">{tl("Rechercher", "Search")}</Label>
						<Input
							id="demand-search"
							className="w-56"
							value={filters.search}
							onChange={(event) => set("search")(event.target.value)}
						/>
					</div>
					<FilterSelect
						id="demand-stage"
						label={tl("Étape du parcours", "Journey Stage")}
						value={filters.stage}
						options={STAGE_ORDER}
						labelOf={stageLabel}
						onChange={set("stage")}
					/>
					<FilterSelect
						id="demand-intent"
						label={tl("Intention", "Intent")}
						value={filters.intent}
						options={INTENT_ORDER}
						labelOf={intentLabel}
						onChange={set("intent")}
					/>
					<FilterSelect
						id="demand-origin"
						label={tl("Source", "Source")}
						value={filters.origin}
						options={origins}
						labelOf={originLabel}
						onChange={set("origin")}
					/>
				</div>
				<p className="text-sm text-muted-foreground" aria-live="polite">
					{tl(`${shown.length} prompt(s) sur ${prompts.length}`, `${shown.length} of ${prompts.length} prompt(s)`)}
				</p>
				{shown.length > 0 && (
					<div className="overflow-x-auto rounded-lg border">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{tl("Prompt proposé", "Proposed Prompt")}</TableHead>
									<TableHead>{tl("Étape et intention", "Stage and Intent")}</TableHead>
									<TableHead>{tl("Prompts IA / mois", "AI Prompts / Month")}</TableHead>
									<TableHead>{tl("Priorité", "Priority")}</TableHead>
									<TableHead>
										<span className="sr-only">{tl("Actions", "Actions")}</span>
									</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{shown.map((prompt) => (
									<PromptRow key={prompt.id} brandId={brandId} prompt={prompt} onChanged={onChanged} />
								))}
							</TableBody>
						</Table>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
