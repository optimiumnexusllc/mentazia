/**
 * What to write next, from what the brand misses, and a free topic. Each
 * generation is one model call, counted against the plan's monthly allowance.
 */

import { IconPencil, IconSparkles } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { intlLocale, tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { lang } from "@/components/search-engines/labels";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { useClientReadOnly } from "@/hooks/use-organizations";
import { generateContentDraftFn, getContentSuggestionsFn } from "@/server/content-fn";
import { type ContentKind, kindLabel, volumeText } from "./labels";
import type { ContentOverview } from "./types";

type Suggestion = Awaited<ReturnType<typeof getContentSuggestionsFn>>[number];
type GenerateInput = Parameters<typeof generateContentDraftFn>[0]["data"];

const KINDS: ContentKind[] = ["answer", "faq", "comparison", "update"];
const MAX_QUESTIONS = 10;

function Allowance({ overview }: { overview: ContentOverview }) {
	const { used, limit, resetsAt } = overview.allowance;
	const resetDate = new Date(resetsAt);
	const month = resetDate.toLocaleDateString(intlLocale(), { month: "long" });
	// French writes the first of the month as an ordinal: "le 1er janvier".
	const day = resetDate.getDate() === 1 && lang() === "fr" ? "1er" : String(resetDate.getDate());
	const reset = `${day} ${month}`;
	const drafts = (n: number) => tl(`${n} rédaction${n > 1 ? "s" : ""}`, `${n} draft${n === 1 ? "" : "s"}`);
	return (
		<p className="text-sm text-muted-foreground" role="status">
			{limit === null
				? tl(`${drafts(used)} ce mois-ci.`, `${drafts(used)} written this month.`)
				: tl(
						`${used} rédaction${used > 1 ? "s" : ""} sur ${limit} ce mois-ci, remise à zéro le ${reset}.`,
						`${used} of ${limit} drafts written this month, reset on ${reset}.`,
					)}
		</p>
	);
}

function useGenerate(onCreated: (id: string) => Promise<void>) {
	const [busyKey, setBusyKey] = useState<string | null>(null);
	const [notice, setNotice] = useState<Notice>(null);
	const generate = async (key: string, data: GenerateInput) => {
		setBusyKey(key);
		setNotice(null);
		try {
			const result = await generateContentDraftFn({ data });
			if (result.ok) await onCreated(result.id);
			else setNotice({ ok: false, text: result.message });
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusyKey(null);
		}
	};
	return { busyKey, notice, generate };
}

function SuggestionCard({
	suggestion,
	busy,
	disabled,
	onWrite,
}: {
	suggestion: Suggestion;
	busy: boolean;
	disabled: boolean;
	onWrite: () => void;
}) {
	return (
		<li className="space-y-2 rounded-lg border p-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="space-y-1">
					<div className="flex flex-wrap items-center gap-2">
						<Badge variant="secondary">{kindLabel(suggestion.kind)}</Badge>
						{suggestion.volume !== null && (
							<span className="text-xs text-muted-foreground">
								{tl("Demande estimée :", "Estimated demand:")} {volumeText(suggestion.volume)} / {tl("mois", "month")}
							</span>
						)}
						{suggestion.drafted && <Badge variant="outline">{tl("Déjà rédigé", "Already drafted")}</Badge>}
					</div>
					<p className="font-medium">{suggestion.title}</p>
					{suggestion.reason && <p className="text-sm text-muted-foreground">{suggestion.reason}</p>}
				</div>
				<Button onClick={onWrite} disabled={disabled || busy}>
					<IconSparkles className={busy ? "animate-pulse" : ""} />
					{busy ? tl("Rédaction…", "Writing…") : tl("Rédiger un brouillon", "Write a Draft")}
				</Button>
			</div>
			{suggestion.questions.length > 0 && (
				<ul className="list-disc space-y-0.5 pl-5 text-sm">
					{suggestion.questions.map((question) => (
						<li key={question}>{question}</li>
					))}
				</ul>
			)}
			{suggestion.competitors.length > 0 && (
				<p className="text-xs text-muted-foreground">
					{tl("Concurrents cités :", "Competitors named:")} {suggestion.competitors.join(", ")}
				</p>
			)}
		</li>
	);
}

function CustomTopic({
	busy,
	disabled,
	onWrite,
}: {
	busy: boolean;
	disabled: boolean;
	onWrite: (custom: NonNullable<GenerateInput["custom"]>) => void;
}) {
	const [kind, setKind] = useState<ContentKind>("answer");
	const [title, setTitle] = useState("");
	const [questions, setQuestions] = useState("");
	const [targetUrl, setTargetUrl] = useState("");
	const list = questions
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.slice(0, MAX_QUESTIONS);
	const items = Object.fromEntries(KINDS.map((value) => [value, kindLabel(value)]));
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Votre propre sujet", "Your Own Topic")}</CardTitle>
				<CardDescription>
					{tl(
						"Indiquez le sujet et les questions auxquelles la page doit répondre.",
						"Enter the topic and the questions the page should answer.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-4 md:grid-cols-2">
				<div className="space-y-1.5">
					<Label htmlFor="custom-kind">{tl("Type de contenu", "Content Type")}</Label>
					<Select items={items} value={kind} onValueChange={(value) => setKind(value as ContentKind)}>
						<SelectTrigger id="custom-kind" className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{KINDS.map((value) => (
								<SelectItem key={value} value={value}>
									{kindLabel(value)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="custom-title">{tl("Sujet", "Topic")}</Label>
					<Input id="custom-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
				</div>
				<div className="space-y-1.5 md:col-span-2">
					<Label htmlFor="custom-questions">{tl("Questions (une par ligne)", "Questions (One per Line)")}</Label>
					<Textarea id="custom-questions" rows={4} value={questions} onChange={(e) => setQuestions(e.target.value)} />
				</div>
				{kind === "update" && (
					<div className="space-y-1.5 md:col-span-2">
						<Label htmlFor="custom-url">{tl("Page à mettre à jour", "Page to Update")}</Label>
						<Input
							id="custom-url"
							type="url"
							placeholder="https://"
							value={targetUrl}
							onChange={(e) => setTargetUrl(e.target.value)}
						/>
					</div>
				)}
				<div className="md:col-span-2">
					<Button
						disabled={disabled || busy || !title.trim() || list.length === 0}
						onClick={() =>
							onWrite({
								kind,
								title: title.trim(),
								questions: list,
								targetUrl: kind === "update" && targetUrl.trim() ? targetUrl.trim() : null,
							})
						}
					>
						<IconPencil />
						{busy ? tl("Rédaction…", "Writing…") : tl("Rédiger un brouillon", "Write a Draft")}
					</Button>
				</div>
			</CardContent>
		</Card>
	);
}

export function SuggestionsTab({
	brandId,
	overview,
	onCreated,
}: {
	brandId: string;
	overview: ContentOverview;
	onCreated: (id: string) => Promise<void>;
}) {
	const { data, isPending, error } = useQuery({
		queryKey: ["content-suggestions", brandId],
		queryFn: () => getContentSuggestionsFn({ data: { brandId } }),
	});
	const { busyKey, notice, generate } = useGenerate(onCreated);
	const { used, limit } = overview.allowance;
	const exhausted = limit !== null && used >= limit;
	const unavailable = overview.llm === "none";
	const readOnly = useClientReadOnly();
	const blocked = exhausted || unavailable || readOnly || busyKey !== null;
	return (
		<div className="space-y-6">
			<Card>
				<CardHeader>
					<CardTitle>{tl("Contenus à créer", "Content to Create")}</CardTitle>
					<CardDescription>
						{tl(
							"Tirés de vos données : les prompts où les IA citent vos concurrents et pas vous, les recherches qu’elles lancent, vos pages qu’elles citent déjà et le rapport Opportunités.",
							"Drawn from your data: the prompts where AI names your competitors but not you, the searches it runs, your pages it already cites and the Opportunities report.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<Allowance overview={overview} />
					{exhausted && (
						<p className="text-sm text-amber-800">
							{tl(
								"Vous avez utilisé toutes les rédactions de ce mois. Passez à une offre supérieure pour en obtenir davantage.",
								"You have used all of this month’s drafts. Upgrade your plan to get more.",
							)}
						</p>
					)}
					{unavailable && (
						<p className="text-sm text-amber-800">
							{tl(
								"Aucun modèle de langage n’est configuré sur ce serveur : la rédaction est indisponible.",
								"No language model is configured on this server: writing is unavailable.",
							)}
						</p>
					)}
					<NoticeLine notice={notice} />
					{isPending && <Skeleton className="h-48 w-full" />}
					{error && <p className="text-sm text-destructive">{error.message}</p>}
					{data && data.length === 0 && (
						<p className="text-sm text-muted-foreground">
							{tl(
								"Aucun manque détecté pour l’instant : il faut quelques jours de réponses suivies. Vous pouvez proposer votre propre sujet ci-dessous.",
								"No gap found yet: it takes a few days of tracked answers. You can propose your own topic below.",
							)}
						</p>
					)}
					{data && data.length > 0 && (
						<ul className="space-y-3">
							{data.map((suggestion) => (
								<SuggestionCard
									key={suggestion.key}
									suggestion={suggestion}
									busy={busyKey === suggestion.key}
									disabled={blocked}
									onWrite={() => generate(suggestion.key, { brandId, key: suggestion.key })}
								/>
							))}
						</ul>
					)}
				</CardContent>
			</Card>
			<CustomTopic
				busy={busyKey === "custom"}
				disabled={blocked}
				onWrite={(custom) => generate("custom", { brandId, custom })}
			/>
		</div>
	);
}
