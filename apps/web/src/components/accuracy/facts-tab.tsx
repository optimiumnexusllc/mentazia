/**
 * The reference sheet: the facts the brand vouches for. A draft can be proposed from the
 * website, but nothing is saved until the customer has reviewed it and pressed Save.
 */

import { IconPlus, IconSparkles, IconTrash } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import type { FactView } from "@workspace/lib/facts";
import {
	FACT_CATEGORIES,
	FACT_IMPORTANCES,
	type FactCategory,
	type FactImportance,
	isFactCategory,
	isFactImportance,
	MAX_FACTS,
} from "@workspace/lib/facts/catalog";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Checkbox } from "@workspace/ui/components/checkbox";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useEffect, useState } from "react";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { getFactsFn, proposeFactsFn, saveFactsFn } from "@/server/accuracy-fn";
import { categoryLabel, formatDay, importanceLabel } from "./labels";

interface Draft {
	key: string;
	id?: string;
	category: FactCategory;
	label: string;
	value: string;
	evidence: string;
	importance: FactImportance;
	updatedAt?: string;
}

type Proposal = Awaited<ReturnType<typeof proposeFactsFn>>[number];

let nextKey = 0;
const newKey = () => `draft-${nextKey++}`;

function fromView(fact: FactView): Draft {
	return {
		key: fact.id,
		id: fact.id,
		category: isFactCategory(fact.category) ? fact.category : "custom",
		label: fact.label,
		value: fact.value,
		evidence: fact.evidence,
		importance: isFactImportance(fact.importance) ? fact.importance : "medium",
		updatedAt: fact.updatedAt,
	};
}

/** The importance a new fact of this kind usually deserves. */
function defaultImportance(category: FactCategory): FactImportance {
	const high: FactCategory[] = ["phone", "address", "headquarters", "price", "website", "legal-name"];
	return high.includes(category) ? "high" : "medium";
}

function FactRow({
	draft,
	onChange,
	onRemove,
}: {
	draft: Draft;
	onChange: (next: Draft) => void;
	onRemove: () => void;
}) {
	const id = (field: string) => `${draft.key}-${field}`;
	const categories = Object.fromEntries(FACT_CATEGORIES.map((category) => [category, categoryLabel(category)]));
	const importances = Object.fromEntries(FACT_IMPORTANCES.map((level) => [level, importanceLabel(level).text]));
	return (
		<li className="grid gap-3 rounded-lg border p-3 md:grid-cols-[12rem_1fr_1fr] md:items-end">
			<div className="space-y-1.5">
				<Label htmlFor={id("category")}>{tl("Type", "Type")}</Label>
				<Select
					items={categories}
					value={draft.category}
					onValueChange={(value) => isFactCategory(value) && onChange({ ...draft, category: value })}
				>
					<SelectTrigger id={id("category")} className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{FACT_CATEGORIES.map((category) => (
							<SelectItem key={category} value={category}>
								{categoryLabel(category)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor={id("label")}>{tl("Intitulé", "Label")}</Label>
				<Input
					id={id("label")}
					value={draft.label}
					maxLength={200}
					placeholder={tl("ex. Prix de l’offre Pro", "e.g. Pro Plan Price")}
					onChange={(event) => onChange({ ...draft, label: event.target.value })}
				/>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor={id("value")}>{tl("Valeur exacte", "Exact Value")}</Label>
				<Input
					id={id("value")}
					value={draft.value}
					maxLength={1000}
					onChange={(event) => onChange({ ...draft, value: event.target.value })}
				/>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor={id("importance")}>{tl("Importance", "Importance")}</Label>
				<Select
					items={importances}
					value={draft.importance}
					onValueChange={(value) => isFactImportance(value) && onChange({ ...draft, importance: value })}
				>
					<SelectTrigger id={id("importance")} className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{FACT_IMPORTANCES.map((level) => (
							<SelectItem key={level} value={level}>
								{importanceLabel(level).text}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor={id("evidence")}>{tl("Justificatif (facultatif)", "Evidence (Optional)")}</Label>
				<Input
					id={id("evidence")}
					value={draft.evidence}
					maxLength={1000}
					placeholder={tl("Lien ou note", "Link or note")}
					onChange={(event) => onChange({ ...draft, evidence: event.target.value })}
				/>
			</div>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs text-muted-foreground">
					{draft.updatedAt
						? tl(`Mis à jour le ${formatDay(draft.updatedAt)}`, `Updated ${formatDay(draft.updatedAt)}`)
						: ""}
				</span>
				<Button variant="ghost" size="sm" onClick={onRemove} aria-label={tl("Retirer ce fait", "Remove This Fact")}>
					<IconTrash className="size-4" />
					{tl("Retirer", "Remove")}
				</Button>
			</div>
		</li>
	);
}

function Proposals({
	proposals,
	onAdd,
	onDismiss,
}: {
	proposals: Proposal[];
	onAdd: (picked: Proposal[]) => void;
	onDismiss: () => void;
}) {
	const [unticked, setUnticked] = useState<Set<number>>(new Set());
	const toggle = (index: number, checked: boolean) => {
		const next = new Set(unticked);
		if (checked) next.delete(index);
		else next.add(index);
		setUnticked(next);
	};
	return (
		<Card className="border-primary/40">
			<CardHeader>
				<CardTitle>{tl("Faits trouvés sur votre site", "Facts Found on Your Site")}</CardTitle>
				<CardDescription>
					{tl(
						"Vérifiez chaque valeur : seuls les faits cochés seront ajoutés à la fiche, que vous pourrez encore modifier avant d’enregistrer.",
						"Check every value: only ticked facts are added to the sheet, which you can still edit before saving.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3">
				<ul className="divide-y rounded-lg border">
					{proposals.map((proposal, index) => {
						const id = `proposal-${index}`;
						return (
							<li key={id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
								<Checkbox
									id={id}
									checked={!unticked.has(index)}
									onCheckedChange={(checked) => toggle(index, checked === true)}
								/>
								<label htmlFor={id} className="flex-1">
									<span className="text-muted-foreground">{categoryLabel(proposal.category)} · </span>
									<span className="font-medium">{proposal.label}</span> : {proposal.value}
									{proposal.evidence && (
										<span className="block text-xs text-muted-foreground">{proposal.evidence}</span>
									)}
								</label>
							</li>
						);
					})}
				</ul>
				<div className="flex flex-wrap gap-2">
					<Button onClick={() => onAdd(proposals.filter((_, index) => !unticked.has(index)))}>
						{tl("Ajouter la sélection", "Add Selection")}
					</Button>
					<Button variant="ghost" onClick={onDismiss}>
						{tl("Ignorer", "Dismiss")}
					</Button>
				</div>
			</CardContent>
		</Card>
	);
}

function useFactSheet(brandId: string) {
	const queryClient = useQueryClient();
	const queryKey = ["accuracy-facts", brandId];
	const query = useQuery({ queryKey, queryFn: () => getFactsFn({ data: { brandId } }) });
	const [drafts, setDrafts] = useState<Draft[]>([]);
	const [dirty, setDirty] = useState(false);
	useEffect(() => {
		if (query.data) {
			setDrafts(query.data.map(fromView));
			setDirty(false);
		}
	}, [query.data]);
	const update = (next: Draft[]) => {
		setDrafts(next);
		setDirty(true);
	};
	const refresh = async () => {
		await queryClient.invalidateQueries({ queryKey });
		await queryClient.invalidateQueries({ queryKey: ["accuracy", brandId] });
	};
	return {
		query,
		drafts,
		dirty,
		update,
		refresh,
		setQueryData: (facts: FactView[]) => queryClient.setQueryData(queryKey, facts),
	};
}

export function FactsTab({ brandId }: { brandId: string }) {
	const sheet = useFactSheet(brandId);
	const [proposals, setProposals] = useState<Proposal[] | null>(null);
	const [busy, setBusy] = useState<"save" | "propose" | null>(null);
	const [notice, setNotice] = useState<Notice>(null);

	const run = async (kind: "save" | "propose", work: () => Promise<void>) => {
		setBusy(kind);
		setNotice(null);
		try {
			await work();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(null);
		}
	};

	const save = () =>
		run("save", async () => {
			const incomplete = sheet.drafts.some((draft) => !draft.label.trim() || !draft.value.trim());
			if (incomplete) {
				setNotice({
					ok: false,
					text: tl("Chaque fait doit avoir un intitulé et une valeur.", "Every fact needs a label and a value."),
				});
				return;
			}
			const saved = await saveFactsFn({
				data: {
					brandId,
					facts: sheet.drafts.map(({ key: _key, updatedAt: _updatedAt, ...fact }) => fact),
				},
			});
			sheet.setQueryData(saved);
			await sheet.refresh();
			setNotice({ ok: true, text: tl("Fiche enregistrée.", "Sheet saved.") });
		});

	const propose = () =>
		run("propose", async () => {
			const found = await proposeFactsFn({ data: { brandId } });
			if (found.length === 0)
				setNotice({
					ok: false,
					text: tl(
						"Aucun fait n’a pu être lu sur votre site. Remplissez la fiche à la main.",
						"No fact could be read from your site. Fill in the sheet by hand.",
					),
				});
			setProposals(found.length > 0 ? found : null);
		});

	const addProposals = (picked: Proposal[]) => {
		const added = picked.map((proposal) => ({
			key: newKey(),
			category: proposal.category,
			label: proposal.label,
			value: proposal.value,
			evidence: proposal.evidence,
			importance: defaultImportance(proposal.category),
		}));
		sheet.update([...sheet.drafts, ...added].slice(0, MAX_FACTS));
		setProposals(null);
	};

	const addBlank = () =>
		sheet.update([
			...sheet.drafts,
			{ key: newKey(), category: "custom", label: "", value: "", evidence: "", importance: "medium" },
		]);

	if (sheet.query.isPending) return <Skeleton className="h-64 w-full" />;
	if (sheet.query.error) return <p className="text-sm text-destructive">{sheet.query.error.message}</p>;

	return (
		<div className="space-y-6">
			{proposals && <Proposals proposals={proposals} onAdd={addProposals} onDismiss={() => setProposals(null)} />}
			<Card>
				<CardHeader>
					<CardTitle>{tl("Faits de référence", "Reference Facts")}</CardTitle>
					<CardDescription>
						{tl(
							"Les informations exactes sur votre marque. Chaque réponse d’IA qui vous cite est comparée à cette fiche.",
							"The exact information about your brand. Every AI answer that mentions you is compared with this sheet.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" onClick={propose} disabled={busy !== null}>
							<IconSparkles className="size-4" />
							{busy === "propose"
								? tl("Lecture du site…", "Reading the site…")
								: tl("Proposer depuis mon site", "Suggest From My Site")}
						</Button>
						<Button variant="outline" onClick={addBlank} disabled={sheet.drafts.length >= MAX_FACTS}>
							<IconPlus className="size-4" />
							{tl("Ajouter un fait", "Add a Fact")}
						</Button>
					</div>
					{sheet.drafts.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							{tl(
								"Aucun fait pour l’instant. Commencez par le nom légal, le téléphone, l’adresse et vos prix publics.",
								"No fact yet. Start with your legal name, phone, address and public prices.",
							)}
						</p>
					) : (
						<ul className="space-y-3">
							{sheet.drafts.map((draft, index) => (
								<FactRow
									key={draft.key}
									draft={draft}
									onChange={(next) => sheet.update(sheet.drafts.map((item, i) => (i === index ? next : item)))}
									onRemove={() => sheet.update(sheet.drafts.filter((_, i) => i !== index))}
								/>
							))}
						</ul>
					)}
					<div className="flex flex-wrap items-center gap-3">
						<Button onClick={save} disabled={busy !== null || !sheet.dirty}>
							{busy === "save" ? tl("Enregistrement…", "Saving…") : tl("Enregistrer la fiche", "Save Sheet")}
						</Button>
						{sheet.dirty && (
							<span className="text-sm text-muted-foreground">
								{tl("Modifications non enregistrées.", "Unsaved changes.")}
							</span>
						)}
						<NoticeLine notice={notice} />
					</div>
				</CardContent>
			</Card>
		</div>
	);
}
