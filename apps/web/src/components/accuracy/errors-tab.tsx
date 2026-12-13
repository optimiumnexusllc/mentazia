/**
 * What AI answers get wrong about the brand: accuracy per assistant, then the open errors,
 * gravest first, each with the answers that made it and the sites they cited.
 */

import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { getModelMeta } from "@workspace/config/models";
import { tl } from "@workspace/i18n";
import { ERROR_STATUSES, FIXED_AFTER_CLEAN_DAYS, isErrorStatus } from "@workspace/lib/facts/catalog";
import { ModelIcon } from "@workspace/ui/brand/model-icon";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@workspace/ui/components/collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useState } from "react";
import { NoticeLine, Stat, useAction } from "@/components/search-engines/ui-parts";
import { type AccuracyView, getAccuracyErrorFn, setAccuracyErrorStatusFn } from "@/server/accuracy-fn";
import { categoryLabel, formatCount, formatDay, formatRate, importanceLabel, statusLabel } from "./labels";

type ErrorRow = AccuracyView["open"][number];

function Pill({ text, tone }: { text: string; tone: string }) {
	return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{text}</span>;
}

function ModelName({ model }: { model: string }) {
	const meta = getModelMeta(model);
	return (
		<span className="inline-flex items-center gap-1.5 whitespace-nowrap">
			<ModelIcon iconId={meta.iconId} />
			{meta.label}
		</span>
	);
}

function ModelTable({ view }: { view: AccuracyView }) {
	if (view.overview.models.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					"Aucune réponse vérifiée sur les 30 derniers jours. Les prochaines réponses qui citent votre marque seront vérifiées automatiquement.",
					"No answer checked over the last 30 days. The next answers that mention your brand will be checked automatically.",
				)}
			</p>
		);
	}
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>{tl("IA", "AI")}</TableHead>
					<TableHead className="text-right">{tl("Réponses vérifiées", "Answers Checked")}</TableHead>
					<TableHead className="text-right">{tl("Conformes", "Correct")}</TableHead>
					<TableHead className="text-right">{tl("Contredites", "Contradicted")}</TableHead>
					<TableHead className="text-right">{tl("Non vérifiables", "Unverifiable")}</TableHead>
					<TableHead className="text-right">{tl("Exactitude", "Accuracy")}</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{view.overview.models.map((row) => (
					<TableRow key={row.model}>
						<TableCell>
							<ModelName model={row.model} />
						</TableCell>
						<TableCell className="text-right">{formatCount(row.answers)}</TableCell>
						<TableCell className="text-right">{formatCount(row.supported)}</TableCell>
						<TableCell className="text-right">{formatCount(row.contradicted)}</TableCell>
						<TableCell className="text-right">{formatCount(row.unverifiable)}</TableCell>
						<TableCell className="text-right font-semibold">{formatRate(row.rate)}</TableCell>
					</TableRow>
				))}
			</TableBody>
		</Table>
	);
}

function StatusPicker({
	brandId,
	error,
	onChanged,
}: {
	brandId: string;
	error: ErrorRow;
	onChanged: () => Promise<void>;
}) {
	const { busy, notice, act } = useAction(onChanged, () =>
		tl("Ce statut n’a pas pu être appliqué.", "This status could not be applied."),
	);
	const items = Object.fromEntries(ERROR_STATUSES.map((status) => [status, statusLabel(status).text]));
	const id = `status-${error.id}`;
	return (
		<div className="space-y-1">
			<label htmlFor={id} className="sr-only">
				{tl("Statut de l’erreur", "Error Status")}
			</label>
			<Select
				items={items}
				value={error.status}
				disabled={busy}
				onValueChange={(status) => {
					if (isErrorStatus(status))
						act(() => setAccuracyErrorStatusFn({ data: { brandId, errorId: error.id, status } }));
				}}
			>
				<SelectTrigger id={id} className="w-40">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{ERROR_STATUSES.map((status) => (
						<SelectItem key={status} value={status}>
							{statusLabel(status).text}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			{notice && !notice.ok && <NoticeLine notice={notice} />}
		</div>
	);
}

function SourceList({ sources }: { sources: ErrorRow["sources"] }) {
	if (sources.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					"Les réponses fautives ne citaient aucune source : l’IA s’appuie sur sa mémoire.",
					"The wrong answers cited no source: the AI relies on its memory.",
				)}
			</p>
		);
	}
	return (
		<ul className="flex flex-wrap gap-2 text-sm">
			{sources.map((source) => (
				<li key={source.domain} className="rounded-md border px-2 py-1">
					{source.domain}{" "}
					<span className="text-muted-foreground">
						({tl(`${source.count} réponse(s)`, `${source.count} answer(s)`)})
					</span>
				</li>
			))}
		</ul>
	);
}

const isWebUrl = (url: string) => url.startsWith("https://") || url.startsWith("http://");

function ErrorDetail({ brandId, errorId }: { brandId: string; errorId: string }) {
	const { data, isPending, error } = useQuery({
		queryKey: ["accuracy-error", brandId, errorId],
		queryFn: () => getAccuracyErrorFn({ data: { brandId, errorId } }),
	});
	if (isPending) return <Skeleton className="h-24 w-full" />;
	if (error || !data)
		return <p className="text-sm text-destructive">{error?.message ?? tl("Introuvable.", "Not found.")}</p>;
	return (
		<div className="space-y-4 rounded-lg bg-muted/40 p-4">
			<section className="space-y-2">
				<h4 className="text-sm font-semibold">{tl("Sources probables", "Likely Sources")}</h4>
				<SourceList sources={data.error.sources} />
			</section>
			<section className="space-y-2">
				<h4 className="text-sm font-semibold">{tl("Réponses concernées", "Answers Involved")}</h4>
				<ul className="space-y-3">
					{data.occurrences.map((occurrence) => (
						<li key={occurrence.runId} className="space-y-1 rounded-md border bg-background p-3 text-sm">
							<p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
								<ModelName model={occurrence.model} />
								<span>· {formatDay(occurrence.seenAt)}</span>
								<span>· « {occurrence.question} »</span>
							</p>
							<blockquote className="border-l-2 border-rose-300 pl-3 italic">{occurrence.excerpt}</blockquote>
							{occurrence.sources.length > 0 && (
								<ul className="space-y-0.5 text-xs">
									{occurrence.sources.map((url) => (
										<li key={url} className="truncate">
											{isWebUrl(url) ? (
												<a
													href={url}
													target="_blank"
													rel="noreferrer noopener"
													className="underline underline-offset-2"
												>
													{url}
												</a>
											) : (
												url
											)}
										</li>
									))}
								</ul>
							)}
						</li>
					))}
				</ul>
			</section>
		</div>
	);
}

function ErrorItem({
	brandId,
	error,
	onChanged,
}: {
	brandId: string;
	error: ErrorRow;
	onChanged: () => Promise<void>;
}) {
	const [open, setOpen] = useState(false);
	const importance = importanceLabel(error.importance);
	const status = statusLabel(error.status);
	return (
		<li className="space-y-3 py-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 flex-1 space-y-1">
					<p className="flex flex-wrap items-center gap-2">
						<Pill text={importance.text} tone={importance.tone} />
						<Pill text={status.text} tone={status.tone} />
						<span className="font-semibold">{error.factLabel || categoryLabel(error.category)}</span>
					</p>
					<p className="text-sm">
						<span className="text-muted-foreground">{tl("Les IA disent :", "AI says:")}</span>{" "}
						<span className="font-medium text-rose-800">{error.stated}</span>
					</p>
					<p className="text-sm">
						<span className="text-muted-foreground">{tl("Valeur attendue :", "Expected value:")}</span>{" "}
						<span className="font-medium text-emerald-800">{error.expected}</span>
					</p>
					<p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
						<span>{tl(`${error.occurrences} réponse(s)`, `${error.occurrences} answer(s)`)}</span>
						<span>
							{tl("Vue du", "Seen from")} {formatDay(error.firstSeenAt)} {tl("au", "to")} {formatDay(error.lastSeenAt)}
						</span>
						{error.models.map((model) => (
							<ModelName key={model} model={model} />
						))}
					</p>
				</div>
				<StatusPicker brandId={brandId} error={error} onChanged={onChanged} />
			</div>
			<Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
				{open ? <IconChevronDown className="size-4" /> : <IconChevronRight className="size-4" />}
				{open
					? tl("Masquer le détail", "Hide Details")
					: tl("Voir les extraits et les sources", "See Excerpts and Sources")}
			</Button>
			{open && <ErrorDetail brandId={brandId} errorId={error.id} />}
		</li>
	);
}

function ErrorList({
	brandId,
	errors,
	onChanged,
}: {
	brandId: string;
	errors: ErrorRow[];
	onChanged: () => Promise<void>;
}) {
	return (
		<ul className="divide-y">
			{errors.map((error) => (
				<ErrorItem key={error.id} brandId={brandId} error={error} onChanged={onChanged} />
			))}
		</ul>
	);
}

export function ErrorsTab({
	brandId,
	view,
	onChanged,
	onEditFacts,
}: {
	brandId: string;
	view: AccuracyView;
	onChanged: () => Promise<void>;
	onEditFacts: () => void;
}) {
	if (view.factCount === 0) {
		return (
			<Card>
				<CardHeader>
					<CardTitle>{tl("Commencez par votre fiche de référence", "Start With Your Reference Sheet")}</CardTitle>
					<CardDescription>
						{tl(
							"Mentazia compare ce que disent les IA à des faits que vous validez : adresse, téléphone, prix, dirigeants… Sans fiche, rien n’est vérifié.",
							"Mentazia compares what AI says with facts you approve: address, phone, prices, executives… Without a sheet, nothing is checked.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<Button onClick={onEditFacts}>{tl("Remplir la fiche", "Fill In the Sheet")}</Button>
				</CardContent>
			</Card>
		);
	}
	const { overview } = view;
	return (
		<div className="space-y-6">
			<div className="grid gap-3 sm:grid-cols-4">
				<Stat label={tl("Exactitude (30 jours)", "Accuracy (30 Days)")} value={formatRate(overview.rate)} />
				<Stat label={tl("Réponses vérifiées", "Answers Checked")} value={formatCount(overview.answers)} />
				<Stat label={tl("Erreurs ouvertes", "Open Errors")} value={formatCount(view.open.length)} />
				<Stat label={tl("Erreurs corrigées", "Fixed Errors")} value={formatCount(overview.statusCounts.fixed)} />
			</div>
			<Card>
				<CardHeader>
					<CardTitle>{tl("Exactitude par IA", "Accuracy by AI")}</CardTitle>
					<CardDescription>
						{tl(
							"Part des affirmations sur votre marque conformes à votre fiche, parmi celles qui ont pu être vérifiées.",
							"Share of claims about your brand that match your sheet, among those that could be checked.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<ModelTable view={view} />
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle>{tl("Erreurs à corriger", "Errors to Fix")}</CardTitle>
					<CardDescription>
						{tl(
							`Les plus graves en premier. Une erreur passe d’elle-même à « Corrigée » après ${FIXED_AFTER_CLEAN_DAYS} jours de relevés sans réapparition.`,
							`Gravest first. An error moves to “Fixed” on its own after ${FIXED_AFTER_CLEAN_DAYS} days of tracking without coming back.`,
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					{view.open.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							{tl("Aucune erreur ouverte. Bonne nouvelle !", "No open error. Good news!")}
						</p>
					) : (
						<ErrorList brandId={brandId} errors={view.open} onChanged={onChanged} />
					)}
				</CardContent>
			</Card>
			{view.closed.length > 0 && <ClosedErrors brandId={brandId} errors={view.closed} onChanged={onChanged} />}
		</div>
	);
}

function ClosedErrors({
	brandId,
	errors,
	onChanged,
}: {
	brandId: string;
	errors: ErrorRow[];
	onChanged: () => Promise<void>;
}) {
	return (
		<Collapsible>
			<CollapsibleTrigger render={<Button variant="outline" size="sm" />}>
				{tl(`Erreurs closes (${errors.length})`, `Closed Errors (${errors.length})`)}
			</CollapsibleTrigger>
			<CollapsibleContent>
				<ErrorList brandId={brandId} errors={errors} onChanged={onChanged} />
			</CollapsibleContent>
		</Collapsible>
	);
}
