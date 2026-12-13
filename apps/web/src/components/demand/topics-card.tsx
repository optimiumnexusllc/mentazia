/** Topics the market asks AI about: estimated demand with its range, trend and the brand's share of voice. */

import { IconChevronDown, IconChevronRight, IconMinus, IconTrendingDown, IconTrendingUp } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Switch } from "@workspace/ui/components/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { Fragment, useMemo, useState } from "react";
import { Sparkline } from "@/components/content/demand-tab";
import { formatNumber } from "@/components/search-engines/labels";
import type { DemandPage } from "@/server/demand-core";
import { IntervalBar, logScale, ShareMeter } from "./charts";
import { CONFIDENCE_STYLES, confidenceLabel, monthName, promptTypeLabel, rangeText, sourceLabel } from "./labels";

type Topic = DemandPage["topics"][number];

const PERCENT = 100;
/** A competitor dominates a topic when it is named in more answers than the brand. */
const dominated = (topic: Topic) => topic.leaderShare !== null && (topic.brandShare ?? 0) < topic.leaderShare;

export function EstimateCell({ estimate, scale }: { estimate: Topic["estimate"]; scale: (value: number) => number }) {
	if (!estimate) {
		return <span className="text-sm text-muted-foreground">{tl("Pas assez de données", "Not enough data")}</span>;
	}
	return (
		<div className="space-y-1">
			<div className="flex items-center gap-2">
				<span className="font-semibold tabular-nums">≈ {formatNumber(estimate.mid)}</span>
				<IntervalBar estimate={estimate} scale={scale} />
			</div>
			<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
				<span className="tabular-nums">{rangeText(estimate)}</span>
				<span className={`rounded px-1.5 py-0.5 ${CONFIDENCE_STYLES[estimate.confidence] ?? ""}`}>
					{confidenceLabel(estimate.confidence)}
				</span>
			</div>
		</div>
	);
}

function TrendCell({ topic }: { topic: Topic }) {
	const { direction, change, peakMonths, months } = topic.trend;
	const icons = { growing: IconTrendingUp, declining: IconTrendingDown, stable: IconMinus };
	const words = {
		growing: tl("En hausse", "Growing"),
		declining: tl("En baisse", "Declining"),
		stable: tl("Stable", "Stable"),
	};
	const Icon = direction ? icons[direction] : null;
	return (
		<div className="space-y-1">
			<Sparkline values={months.map((month) => month.volume)} label={tl("Tendance sur 12 mois", "12-month trend")} />
			{direction && Icon ? (
				<p className="flex items-center gap-1 text-xs">
					<Icon className="size-3.5" aria-hidden="true" />
					{words[direction]}
					{change !== null && ` (${change > 0 ? "+" : ""}${Math.round(change * PERCENT)} %)`}
				</p>
			) : (
				<p className="text-xs text-muted-foreground">{tl("Historique trop court", "History too short")}</p>
			)}
			{peakMonths.length > 0 && (
				<p className="text-xs text-muted-foreground">
					{tl("Pics possibles :", "Possible peaks:")} {peakMonths.map(monthName).join(", ")}
				</p>
			)}
		</div>
	);
}

function VoiceCell({ topic }: { topic: Topic }) {
	if (topic.runs === 0) {
		return (
			<span className="text-xs text-muted-foreground">
				{tl("Aucun prompt suivi sur ce sujet", "No tracked prompt on this topic")}
			</span>
		);
	}
	return (
		<div className="space-y-1">
			<ShareMeter share={topic.shareOfVoice} label={tl("Part de voix", "Share of voice")} />
			{topic.leader && (
				<p className={`text-xs ${dominated(topic) ? "font-medium text-rose-800" : "text-muted-foreground"}`}>
					{dominated(topic) ? tl("Domine :", "Leads:") : tl("Concurrent principal :", "Top competitor:")} {topic.leader}
				</p>
			)}
		</div>
	);
}

function TopicDetails({ topic }: { topic: Topic }) {
	return (
		<div className="grid gap-4 p-2 text-sm md:grid-cols-3">
			<section>
				<h4 className="mb-1 font-medium">{tl("Types de prompts (estimation)", "Prompt Types (Estimate)")}</h4>
				<ul className="space-y-1">
					{topic.promptTypes.map((type) => (
						<li key={type.type}>
							{promptTypeLabel(type.type)} · {Math.round(type.share * PERCENT)} %
							{topic.estimate && (
								<span className="text-muted-foreground">
									{" "}
									· {rangeText(type)} / {tl("mois", "month")}
								</span>
							)}
							{type.examples[0] && <p className="text-xs text-muted-foreground">« {type.examples[0]} »</p>}
						</li>
					))}
				</ul>
			</section>
			<section>
				<h4 className="mb-1 font-medium">
					{tl("Questions réelles et prompts suivis", "Real Questions and Tracked Prompts")}
				</h4>
				<ul className="list-disc space-y-1 pl-4">
					{topic.trackedPrompts.map((prompt) => (
						<li key={prompt.promptId}>
							{prompt.value} <Badge variant="outline">{tl("suivi", "tracked")}</Badge>
						</li>
					))}
					{topic.questions.map((question) => (
						<li key={question}>{question}</li>
					))}
				</ul>
				{topic.keywords.length > 0 && (
					<p className="mt-2 text-xs text-muted-foreground">
						{tl("Mots-clés mesurés :", "Measured keywords:")} {topic.keywords.join(" · ")}
					</p>
				)}
			</section>
			<section>
				<h4 className="mb-1 font-medium">{tl("Sources de l’estimation", "Estimate Sources")}</h4>
				{topic.estimate ? (
					<ul className="space-y-1">
						{topic.estimate.sources.map((source) => (
							<li key={source.kind}>
								{sourceLabel(source.kind)} : {formatNumber(source.volume)} / {tl("mois", "month")}
							</li>
						))}
						<li className="text-xs text-muted-foreground">
							{topic.estimate.ratio.calibrated
								? tl(
										`Conversion recherches → prompts IA : ${topic.estimate.ratio.value} (calée sur ${topic.estimate.ratio.pairs} mots-clés de votre marché).`,
										`Searches → AI prompts conversion: ${topic.estimate.ratio.value} (fitted on ${topic.estimate.ratio.pairs} keywords of your market).`,
									)
								: tl(
										`Conversion recherches → prompts IA : ${topic.estimate.ratio.value} par défaut (pas assez de mots-clés pour la caler).`,
										`Searches → AI prompts conversion: default ${topic.estimate.ratio.value} (not enough keywords to fit it).`,
									)}
						</li>
					</ul>
				) : (
					<p className="text-muted-foreground">
						{tl(
							"Aucune source ne donne de volume pour ce sujet dans votre marché.",
							"No source gives a volume for this topic in your market.",
						)}
					</p>
				)}
			</section>
		</div>
	);
}

const COLUMNS = 4;

function TopicRow({ topic, scale }: { topic: Topic; scale: (value: number) => number }) {
	const [open, setOpen] = useState(false);
	const Chevron = open ? IconChevronDown : IconChevronRight;
	return (
		<Fragment>
			<TableRow>
				<TableCell className="max-w-72 whitespace-normal align-top">
					<button
						type="button"
						className="flex items-start gap-1 text-left font-medium"
						onClick={() => setOpen((value) => !value)}
						aria-expanded={open}
					>
						<Chevron className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
						{topic.label}
					</button>
					<p className="pl-5 text-xs text-muted-foreground">{topic.keywords.slice(0, 3).join(" · ")}</p>
				</TableCell>
				<TableCell className="align-top">
					<EstimateCell estimate={topic.estimate} scale={scale} />
				</TableCell>
				<TableCell className="align-top">
					<TrendCell topic={topic} />
				</TableCell>
				<TableCell className="align-top">
					<VoiceCell topic={topic} />
				</TableCell>
			</TableRow>
			{open && (
				<TableRow className="bg-muted/30 hover:bg-muted/30">
					<TableCell colSpan={COLUMNS} className="whitespace-normal">
						<TopicDetails topic={topic} />
					</TableCell>
				</TableRow>
			)}
		</Fragment>
	);
}

export function TopicsCard({ topics }: { topics: Topic[] }) {
	const [onlyDominated, setOnlyDominated] = useState(false);
	const shown = useMemo(() => (onlyDominated ? topics.filter(dominated) : topics), [topics, onlyDominated]);
	const scale = useMemo(() => logScale(Math.max(1, ...topics.map((topic) => topic.estimate?.high ?? 0))), [topics]);
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					{tl("Sujets", "Topics")}
					<Badge variant="outline">{tl("Estimation", "Estimate")}</Badge>
				</CardTitle>
				<CardDescription>
					{tl(
						"Les besoins de votre marché, regroupés à partir de vos prompts, mots-clés et des questions réellement posées. Prompts IA par mois : la valeur centrale et une fourchette qui contient la vraie valeur 8 fois sur 10 si le modèle est juste. Part de voix : vos mentions parmi toutes les marques citées dans les réponses suivies sur 30 jours.",
						"Your market’s needs, grouped from your prompts, keywords and the questions people really ask. AI prompts a month: a central value and a range that holds the true value 8 times out of 10 if the model is right. Share of voice: your mentions among every brand named in tracked answers over 30 days.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="flex items-center gap-2">
					<Switch id="demand-dominated" checked={onlyDominated} onCheckedChange={setOnlyDominated} />
					<Label htmlFor="demand-dominated">
						{tl("Seulement les sujets dominés par un concurrent", "Only Topics a Competitor Leads")}
					</Label>
				</div>
				{shown.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{topics.length === 0
							? tl(
									"Pas encore de sujets. Ils apparaissent après la première mesure (automatique, ou « Mesurer maintenant »).",
									"No topics yet. They appear after the first measurement (automatic, or “Measure Now”).",
								)
							: tl("Aucun sujet dominé par un concurrent.", "No topic led by a competitor.")}
					</p>
				) : (
					<div className="overflow-x-auto rounded-lg border">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{tl("Sujet", "Topic")}</TableHead>
									<TableHead>{tl("Prompts IA / mois (estimation)", "AI Prompts / Month (Estimate)")}</TableHead>
									<TableHead>{tl("Tendance", "Trend")}</TableHead>
									<TableHead>{tl("Part de voix", "Share of Voice")}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{shown.map((topic) => (
									<TopicRow key={topic.key} topic={topic} scale={scale} />
								))}
							</TableBody>
						</Table>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
