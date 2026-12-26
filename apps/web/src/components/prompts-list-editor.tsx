import { IconInfoCircle } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { getModelMeta } from "@workspace/config/models";
import {
	PREMIUM_MODELS,
	PREMIUM_RUNS_PER_DAY,
	premiumModelLabel,
	premiumSlotsUsed,
	selectPremiumModels,
} from "@workspace/config/plans";
import { tl } from "@workspace/i18n";
import { describeSkipped, parseBulkPrompts } from "@workspace/lib/bulk-prompts";
import { MAX_PROMPT_CHARS, MAX_PROMPTS } from "@workspace/lib/constants";
import { ModelIcon } from "@workspace/ui/brand/model-icon";
import { Button } from "@workspace/ui/components/button";
import { Checkbox } from "@workspace/ui/components/checkbox";
import { Input } from "@workspace/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@workspace/ui/components/popover";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Switch } from "@workspace/ui/components/switch";
import { TagsInput } from "@workspace/ui/components/tags-input";
import { Textarea } from "@workspace/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@workspace/ui/components/tooltip";
import { cn } from "@workspace/ui/lib/utils";
import { Inbox, ListPlus, Plus, Sparkles, X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { useOrganizationParams } from "@/hooks/use-route-params";
import { tagLabel } from "@/lib/prompt-tags";

function bulkAddLabel(count: number): string {
	if (count === 0) return tl("Ajouter des prompts", "Add Prompts");
	return tl(`Ajouter ${count} prompt${count > 1 ? "s" : ""}`, `Add ${count} Prompt${count === 1 ? "" : "s"}`);
}
export interface EditablePrompt {
	id?: string;
	_key: string;
	value: string;
	enabled: boolean;
	tags: string[];
	systemTags: string[];
	premiumModels: string[];
	suggested?: boolean;
}

export interface PremiumAllowance {
	total: number;
	assignedElsewhere: number;
}

export function newPromptEntry(partial?: Partial<EditablePrompt>): EditablePrompt {
	return {
		_key: uuidv4(),
		value: partial?.value ?? "",
		enabled: partial?.enabled ?? true,
		tags: partial?.tags ?? [],
		systemTags: partial?.systemTags ?? [],
		premiumModels: partial?.premiumModels ?? [],
		...(partial?.id ? { id: partial.id } : {}),
		...(partial?.suggested ? { suggested: true } : {}),
	};
}

/** Both places that offer more pairings send you to the same page. */
function BillingLink({ children }: { children: ReactNode }) {
	const params = useOrganizationParams();
	return (
		<Link to="/app/org/$org/settings/billing" params={params} className="underline">
			{children}
		</Link>
	);
}

/**
 * Which premium models a prompt is tracked on. A popover rather than a checkbox
 * per model because the table has one narrow column for this and the list grows
 * as more models ship a usable web-search tool.
 */
function PremiumModelsField({
	selected,
	promptEnabled,
	atCapacity,
	onChange,
	showLabel,
}: {
	selected: string[];
	promptEnabled: boolean;
	atCapacity: boolean;
	onChange: (models: string[]) => void;
	showLabel?: boolean;
}) {
	const summary = selected.length === 0 ? tl("Aucun", "None") : selected.map(premiumModelLabel).join(", ");

	return (
		<Popover>
			<PopoverTrigger
				render={
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={!promptEnabled}
						className="h-8 w-full justify-center gap-1 px-2"
						aria-label={tl(`Modèles premium : ${summary}`, `Premium models: ${summary}`)}
					/>
				}
			>
				{selected.length === 0 ? (
					<span className="text-muted-foreground">{showLabel ? tl("Premium : aucun", "Premium: none") : "—"}</span>
				) : (
					<>
						{selected.map((model) => (
							<ModelIcon key={model} iconId={getModelMeta(model).iconId} className="size-3.5" />
						))}
						{showLabel && <span className="ml-1 text-xs">{summary}</span>}
					</>
				)}
			</PopoverTrigger>
			<PopoverContent align="end" className="w-64 space-y-1 p-2">
				{PREMIUM_MODELS.map((model) => {
					const checked = selected.includes(model);
					return (
						<button
							type="button"
							key={model}
							disabled={atCapacity && !checked}
							// Normalized through the catalog on every toggle, because that is
							// what the server stores — appending in click order instead would
							// reshuffle the row the moment a save came back.
							onClick={() =>
								onChange(selectPremiumModels(checked ? selected.filter((m) => m !== model) : [...selected, model]))
							}
							className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
						>
							<Checkbox checked={checked} disabled={atCapacity && !checked} className="pointer-events-none" />
							<ModelIcon iconId={getModelMeta(model).iconId} className="size-4" />
							<span className="flex-1">{premiumModelLabel(model)}</span>
							<span className="font-mono text-[10px] text-muted-foreground tabular-nums">
								{PREMIUM_RUNS_PER_DAY}×/jour
							</span>
						</button>
					);
				})}
				{atCapacity && (
					<p className="px-2 pt-1 text-xs text-muted-foreground">
						Plus d’association premium disponible. Décochez-en une, ou <BillingLink>achetez-en plus</BillingLink>.
					</p>
				)}
			</PopoverContent>
		</Popover>
	);
}

/**
 * Every column layout the table can take, spelled out rather than assembled at
 * runtime: Tailwind only generates class names that appear literally in source.
 */
const GRID_COLS: Record<string, string> = {
	"system-basic": "md:grid-cols-[2.25rem_minmax(0,1fr)_6rem_minmax(14rem,1fr)_2.75rem]",
	"system-premium": "md:grid-cols-[2.25rem_minmax(0,1fr)_6rem_minmax(14rem,1fr)_5.5rem_2.75rem]",
	"plain-basic": "md:grid-cols-[2.25rem_minmax(0,1fr)_minmax(14rem,1fr)_2.75rem]",
	"plain-premium": "md:grid-cols-[2.25rem_minmax(0,1fr)_minmax(14rem,1fr)_5.5rem_2.75rem]",
};

interface PromptsListEditorProps {
	prompts: EditablePrompt[];
	onChange: (next: EditablePrompt[]) => void;
	showSystemTags?: boolean;
	/** `_key`s of rows edited since the last save, flagged with an accent rail
	 *  so a change is findable in a list of up to {@link MAX_PROMPTS} rows. */
	changedKeys?: ReadonlySet<string>;
	/** Omit to hide the premium column — self-hosted, or a plan with no pool. */
	premium?: PremiumAllowance;
	leading?: ReactNode;
	pendingRows?: number;
	/** Off where the plan's own budget is shown, so two different ceilings never sit side by side. */
	showCount?: boolean;
}

function tooLongError(lines: number): string {
	const one = lines === 1;
	return tl(
		`${one ? "Une ligne dépasse" : `${lines} lignes dépassent`} ${MAX_PROMPT_CHARS} caractères. Raccourcissez-${one ? "la" : "les"} pour continuer.`,
		`${one ? "One line is" : `${lines} lines are`} over ${MAX_PROMPT_CHARS} characters. Shorten ${one ? "it" : "them"} to continue.`,
	);
}

function overCapacityError(lines: number): string {
	const one = lines === 1;
	return tl(
		`Ce collage dépasse la limite de ${MAX_PROMPTS} prompts de ${lines}. Retirez ${one ? "une ligne" : "quelques lignes"} pour continuer.`,
		`This paste is ${lines} prompt${one ? "" : "s"} over the ${MAX_PROMPTS} limit. Remove ${one ? "a line" : "some lines"} to continue.`,
	);
}

function bulkPasteError(overCapacity: number, tooLong: number): string | null {
	if (tooLong > 0) return tooLongError(tooLong);
	if (overCapacity > 0) return overCapacityError(overCapacity);
	return null;
}

function useBulkPaste(filledValues: string[], onAdd: (values: string[]) => void) {
	const [bulkOpen, setBulkOpen] = useState(false);
	const [bulkText, setBulkText] = useState("");

	const bulkPreview = useMemo(
		() => parseBulkPrompts(bulkText, { existing: filledValues, limit: MAX_PROMPTS }),
		[bulkText, filledValues],
	);

	// Over capacity blocks the whole paste rather than quietly taking the lines
	// that fit, so nobody submits a list believing all of it landed.
	const overCapacity = bulkPreview.skipped.overCapacity.length;
	const tooLong = bulkPreview.skipped.tooLong.length;
	const closeBulk = () => {
		setBulkOpen(false);
		setBulkText("");
	};

	return {
		bulkOpen,
		setBulkOpen,
		bulkText,
		setBulkText,
		bulkPreview,
		bulkNotice: bulkText.trim().length > 0 ? describeSkipped(bulkPreview.skipped) : null,
		bulkError: bulkPasteError(overCapacity, tooLong),
		closeBulk,
		addBulk: () => {
			if (bulkPreview.added.length === 0 || overCapacity > 0 || tooLong > 0) return;
			onAdd(bulkPreview.added);
			closeBulk();
		},
	};
}

/** Counted against the current prompts, so keys from regenerated suggestions don't linger. */
function useRowSelection(prompts: EditablePrompt[]) {
	const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
	const liveSelectedCount = prompts.reduce((count, p) => (selectedKeys.has(p._key) ? count + 1 : count), 0);
	const allSelected = prompts.length > 0 && liveSelectedCount === prompts.length;

	return {
		selectedKeys,
		liveSelectedCount,
		allSelected,
		toggleSelect: (key: string) =>
			setSelectedKeys((prev) => {
				const next = new Set(prev);
				if (next.has(key)) next.delete(key);
				else next.add(key);
				return next;
			}),
		toggleSelectAll: () => setSelectedKeys(allSelected ? new Set() : new Set(prompts.map((p) => p._key))),
		clearSelection: () => setSelectedKeys(new Set()),
	};
}

function ColumnHeader({
	gridCols,
	showSystemTags,
	premium,
	allSelected,
	onToggleSelectAll,
	disabled,
}: {
	gridCols: string;
	showSystemTags: boolean;
	premium?: PremiumAllowance;
	allSelected: boolean;
	onToggleSelectAll: () => void;
	disabled: boolean;
}) {
	return (
		<div className={`hidden md:grid ${gridCols} gap-2 text-sm font-medium text-muted-foreground border-b pb-2`}>
			<div className="flex justify-center">
				<Checkbox
					checked={allSelected}
					onCheckedChange={onToggleSelectAll}
					disabled={disabled}
					aria-label={allSelected ? "Désélectionner tous les prompts" : "Sélectionner tous les prompts"}
				/>
			</div>
			<div className="flex items-center gap-1 min-w-0">
				Texte du prompt
				<Tooltip>
					<TooltipTrigger render={<IconInfoCircle className="h-3.5 w-3.5 text-muted-foreground cursor-help" />} />
					<TooltipContent>
						<p className="max-w-xs">La question ou requête envoyée aux modèles IA pour analyse.</p>
					</TooltipContent>
				</Tooltip>
			</div>
			{showSystemTags && (
				<div className="hidden md:flex items-center gap-1">
					Système
					<Tooltip>
						<TooltipTrigger render={<IconInfoCircle className="h-3.5 w-3.5 text-muted-foreground cursor-help" />} />
						<TooltipContent>
							<p className="max-w-xs">
								Tags générés automatiquement, comme « marque » ou « hors marque », selon le contenu du prompt.
							</p>
						</TooltipContent>
					</Tooltip>
				</div>
			)}
			<div className="flex items-center gap-1 min-w-0">
				Tags
				<Tooltip>
					<TooltipTrigger render={<IconInfoCircle className="h-3.5 w-3.5 text-muted-foreground cursor-help" />} />
					<TooltipContent>
						<p className="max-w-xs">Libellés personnalisés pour organiser et filtrer les prompts.</p>
					</TooltipContent>
				</Tooltip>
			</div>
			{premium && (
				<div className="flex items-center justify-center gap-1">
					Premium
					<Tooltip>
						<TooltipTrigger render={<IconInfoCircle className="h-3.5 w-3.5 text-muted-foreground cursor-help" />} />
						<TooltipContent>
							<p className="max-w-xs">
								Suivez aussi ce prompt sur un modèle appelé directement avec sa propre recherche web, pour une réponse
								sourcée avec citations — {PREMIUM_RUNS_PER_DAY}× par jour. Chaque modèle choisi ici utilise une des
								associations premium de l’organisation, en plus des plateformes suivies par la marque, qui tournent de
								toute façon sur chaque prompt.
							</p>
						</TooltipContent>
					</Tooltip>
				</div>
			)}
			<div className="flex justify-center">
				<span className="sr-only">Activé</span>
			</div>
		</div>
	);
}

function PromptTextField({
	prompt,
	onValueChange,
	onRemove,
	className,
}: {
	prompt: EditablePrompt;
	onValueChange: (value: string) => void;
	onRemove: () => void;
	className?: string;
}) {
	const removable = !prompt.id;
	return (
		<div className={cn("relative", className)}>
			{prompt.suggested && (
				<Tooltip>
					<TooltipTrigger
						render={
							<span className="absolute inset-y-0 left-2.5 flex items-center text-primary">
								<Sparkles className="size-3.5" aria-label="Suggéré" />
							</span>
						}
					/>
					<TooltipContent>Suggéré. Enregistrez pour le suivre, ou retirez-le.</TooltipContent>
				</Tooltip>
			)}
			<Input
				value={prompt.value}
				onChange={(e) => onValueChange(e.target.value)}
				maxLength={MAX_PROMPT_CHARS}
				placeholder="Saisissez le texte du prompt…"
				className={cn("min-w-0", prompt.suggested && "pl-8", removable && "pr-8")}
			/>
			{removable && (
				<button
					type="button"
					onClick={onRemove}
					aria-label={prompt.value ? `Remove "${prompt.value}"` : "Retirer le prompt"}
					className="absolute inset-y-0 right-1.5 my-auto flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
				>
					<X className="size-3.5" />
				</button>
			)}
		</div>
	);
}

const PENDING_WIDTHS = ["70%", "52%", "63%", "46%", "58%"];

function PendingRows({ count, gridCols }: { count: number; gridCols: string }) {
	return (
		<>
			{PENDING_WIDTHS.slice(0, count).map((width) => (
				<div key={width} aria-hidden className={`grid grid-cols-1 ${gridCols} gap-2 items-center py-2`}>
					<Skeleton className="hidden md:block mx-auto size-4 rounded-[4px]" />
					<Skeleton className="h-4" style={{ width }} />
				</div>
			))}
		</>
	);
}

function PromptRow({
	prompt,
	index,
	total,
	update,
	remove,
	allTagOptions,
	showSystemTags,
	changedKeys,
	premium,
	premiumAtCapacity,
	gridCols,
	selected,
	onToggleSelect,
}: {
	prompt: EditablePrompt;
	index: number;
	total: number;
	update: (index: number, patch: Partial<EditablePrompt>) => void;
	remove: (index: number) => void;
	allTagOptions: { value: string }[];
	showSystemTags: boolean;
	changedKeys?: ReadonlySet<string>;
	premium?: PremiumAllowance;
	premiumAtCapacity: boolean;
	gridCols: string;
	selected: boolean;
	onToggleSelect: () => void;
}) {
	return (
		<div
			className={cn(
				"-ml-3 border-l-2 pl-3 transition-colors",
				changedKeys?.has(prompt._key) ? "border-amber-500" : "border-transparent",
				!prompt.enabled && "opacity-60",
			)}
		>
			{changedKeys?.has(prompt._key) && <span className="sr-only">Modifications non enregistrées</span>}
			<div className={`md:hidden flex flex-col gap-2 pb-3 ${index < total - 1 ? "border-b" : ""}`}>
				<div className="flex items-start gap-2">
					<PromptTextField
						prompt={prompt}
						onValueChange={(value) => update(index, { value })}
						onRemove={() => remove(index)}
						className="min-w-0 flex-1"
					/>
					<div className="pt-2">
						<Switch
							checked={prompt.enabled}
							onCheckedChange={(checked) => update(index, { enabled: checked })}
							aria-label={prompt.enabled ? "Désactiver le prompt" : "Activer le prompt"}
						/>
					</div>
				</div>
				<TagsInput
					value={prompt.tags}
					onValueChange={(tags) => update(index, { tags })}
					options={allTagOptions}
					placeholder="Ajouter un tag…"
					searchPlaceholder="Rechercher ou créer un tag…"
					normalizeValue={(raw) => raw.toLowerCase().trim()}
				/>
				{premium && (
					<PremiumModelsField
						selected={prompt.premiumModels}
						promptEnabled={prompt.enabled}
						atCapacity={premiumAtCapacity}
						onChange={(premiumModels) => update(index, { premiumModels })}
						showLabel
					/>
				)}
			</div>

			<div className={`hidden md:grid ${gridCols} gap-2 items-start`}>
				<div className="flex justify-center pt-2">
					<Checkbox checked={selected} onCheckedChange={onToggleSelect} aria-label="Sélectionner le prompt" />
				</div>
				<PromptTextField
					prompt={prompt}
					onValueChange={(value) => update(index, { value })}
					onRemove={() => remove(index)}
				/>
				{showSystemTags && (
					<TagsInput
						value={prompt.systemTags}
						options={prompt.systemTags.map((tag) => ({ value: tag, label: tagLabel(tag) }))}
						onValueChange={() => {}}
						disabled
						placeholder="—"
					/>
				)}
				<TagsInput
					value={prompt.tags}
					onValueChange={(tags) => update(index, { tags })}
					options={allTagOptions}
					placeholder="Ajouter un tag…"
					searchPlaceholder="Rechercher ou créer un tag…"
					normalizeValue={(raw) => raw.toLowerCase().trim()}
				/>
				{premium && (
					<div className="flex justify-center pt-1">
						<PremiumModelsField
							selected={prompt.premiumModels}
							promptEnabled={prompt.enabled}
							atCapacity={premiumAtCapacity}
							onChange={(premiumModels) => update(index, { premiumModels })}
						/>
					</div>
				)}
				<div className="flex justify-center pt-2">
					<Switch
						checked={prompt.enabled}
						onCheckedChange={(checked) => update(index, { enabled: checked })}
						aria-label={prompt.enabled ? "Désactiver le prompt" : "Activer le prompt"}
					/>
				</div>
			</div>
		</div>
	);
}

function BulkPasteBox({ bulk }: { bulk: ReturnType<typeof useBulkPaste> }) {
	return (
		<div className="space-y-2 rounded-md border bg-muted/40 p-3">
			<Textarea
				value={bulk.bulkText}
				onChange={(e) => bulk.setBulkText(e.target.value)}
				placeholder="Un prompt par ligne"
				rows={6}
				aria-label="Prompts à ajouter, un par ligne"
			/>
			<div className="flex flex-wrap items-center gap-2">
				<Button
					size="sm"
					type="button"
					onClick={bulk.addBulk}
					disabled={bulk.bulkPreview.added.length === 0 || bulk.bulkError !== null}
				>
					{bulkAddLabel(bulk.bulkPreview.added.length)}
				</Button>
				<Button variant="ghost" size="sm" type="button" onClick={bulk.closeBulk}>
					Annuler
				</Button>
				{bulk.bulkNotice && <span className="text-xs text-muted-foreground">{bulk.bulkNotice}</span>}
			</div>
			{bulk.bulkError && (
				<p role="alert" className="text-xs text-destructive">
					{bulk.bulkError}
				</p>
			)}
		</div>
	);
}

export function PromptsListEditor({
	prompts,
	onChange,
	showSystemTags = true,
	changedKeys,
	premium,
	leading,
	pendingRows = 0,
	showCount = true,
}: PromptsListEditorProps) {
	const allTagOptions = useMemo(() => {
		const set = new Set<string>();
		for (const p of prompts) for (const t of p.tags) set.add(t);
		return [...set].sort().map((t) => ({ value: t }));
	}, [prompts]);

	const update = (index: number, patch: Partial<EditablePrompt>) => {
		onChange(prompts.map((p, i) => (i === index ? { ...p, ...patch } : p)));
	};
	const remove = (index: number) => onChange(prompts.filter((_, i) => i !== index));
	const add = () => {
		if (prompts.length >= MAX_PROMPTS) return;
		onChange([...prompts, newPromptEntry()]);
	};

	// A row only takes a slot once it has text. Blank rows are how this editor
	// stages a new prompt and they're dropped on save, so counting them against
	// the cap would refuse prompts the list still has room for.
	const filledValues = useMemo(() => prompts.map((p) => p.value).filter((v) => v.trim().length > 0), [prompts]);
	const atCapacity = filledValues.length >= MAX_PROMPTS;

	const bulk = useBulkPaste(filledValues, (added) =>
		onChange([...prompts, ...added.map((value) => newPromptEntry({ value }))]),
	);

	const { selectedKeys, liveSelectedCount, allSelected, toggleSelect, toggleSelectAll, clearSelection } =
		useRowSelection(prompts);

	const applyEnabledToSelection = (enabled: boolean) => {
		if (liveSelectedCount === 0) return;
		onChange(prompts.map((p) => (selectedKeys.has(p._key) ? { ...p, enabled } : p)));
	};

	const validCount = prompts.filter((p) => p.enabled && p.value.trim().length > 0).length;

	// Live pool usage: other brands' assignments plus whatever is ticked here,
	// so the cap applies before a save rather than being rejected by the server.
	const premiumUsed = premium ? premium.assignedElsewhere + premiumSlotsUsed(prompts) : 0;
	const premiumAtCapacity = premium ? premiumUsed >= premium.total : false;

	// Columns: [select] [text] [system?] [tags] [premium?] [switch].
	const gridCols = GRID_COLS[`${showSystemTags ? "system" : "plain"}-${premium ? "premium" : "basic"}`];

	return (
		<div className="space-y-4">
			{liveSelectedCount > 0 && (
				<div className="hidden md:flex flex-wrap items-center justify-between gap-x-2 gap-y-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
					<span className="text-muted-foreground">
						<strong className="text-foreground">{liveSelectedCount}</strong> sélectionné(s)
					</span>
					<div className="flex items-center gap-2">
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => applyEnabledToSelection(true)}
							className="cursor-pointer"
						>
							Activer
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => applyEnabledToSelection(false)}
							className="cursor-pointer"
						>
							Désactiver
						</Button>
						<Button type="button" size="sm" variant="ghost" onClick={clearSelection} className="cursor-pointer">
							Effacer
						</Button>
					</div>
				</div>
			)}

			{premium && (
				<p className="text-sm text-muted-foreground">
					Premium :{" "}
					<span className="font-medium text-foreground">
						{premiumUsed} sur {premium.total}
					</span>{" "}
					associations utilisées dans l’organisation, une par modèle sur lequel un prompt est suivi.
					{premiumAtCapacity && (
						<>
							{" "}
							Libérez-en une, ou <BillingLink>achetez-en plus</BillingLink>.
						</>
					)}
				</p>
			)}

			<ColumnHeader
				gridCols={gridCols}
				showSystemTags={showSystemTags}
				premium={premium}
				allSelected={allSelected}
				onToggleSelectAll={toggleSelectAll}
				disabled={prompts.length === 0}
			/>

			{leading}

			{pendingRows > 0 && <PendingRows count={pendingRows} gridCols={gridCols} />}

			{prompts.length === 0 && pendingRows === 0 ? (
				<div className="border-2 border-dashed border-muted rounded-lg min-h-48 flex items-center justify-center">
					<div className="text-center py-8 text-muted-foreground">
						<Inbox className="h-12 w-12 mx-auto mb-4 opacity-50" />
						<p>Aucun prompt pour l’instant.</p>
					</div>
				</div>
			) : (
				<div className="space-y-3">
					{prompts.map((prompt, index) => (
						<PromptRow
							key={prompt._key}
							prompt={prompt}
							index={index}
							total={prompts.length}
							update={update}
							remove={remove}
							allTagOptions={allTagOptions}
							showSystemTags={showSystemTags}
							changedKeys={changedKeys}
							premium={premium}
							premiumAtCapacity={premiumAtCapacity}
							gridCols={gridCols}
							selected={selectedKeys.has(prompt._key)}
							onToggleSelect={() => toggleSelect(prompt._key)}
						/>
					))}
				</div>
			)}

			{!atCapacity && (
				<div className="flex flex-wrap items-center gap-2">
					{prompts.length < MAX_PROMPTS && (
						<Button
							variant="outline"
							size="sm"
							type="button"
							onClick={add}
							className="flex items-center gap-2 cursor-pointer"
						>
							<Plus className="h-4 w-4" /> Ajouter un prompt
						</Button>
					)}
					<Button
						variant="outline"
						size="sm"
						type="button"
						onClick={() => bulk.setBulkOpen((open) => !open)}
						className="flex items-center gap-2 cursor-pointer"
					>
						<ListPlus className="h-4 w-4" /> Ajouter plusieurs
					</Button>
				</div>
			)}

			{bulk.bulkOpen && !atCapacity && <BulkPasteBox bulk={bulk} />}

			{atCapacity && (
				<p className="text-xs text-muted-foreground">
					Maximum de {MAX_PROMPTS} prompts autorisés. Supprimez-en un pour en ajouter un nouveau.
				</p>
			)}

			{showCount && (
				<p className="text-xs text-muted-foreground">
					<strong>
						{validCount}/{MAX_PROMPTS}
					</strong>{" "}
					prompts configurés
				</p>
			)}
		</div>
	);
}
