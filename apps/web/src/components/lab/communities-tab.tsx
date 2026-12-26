import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getModelMeta } from "@workspace/config/models";
import { intlLocale, tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useState } from "react";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { getCommunitiesFn, refreshCommunitiesFn } from "@/server/lab-fn";

const KIND_LABEL: Record<string, () => string> = {
	forum: () => tl("Forum", "Forum"),
	video: () => tl("Vidéo", "Video"),
	reviews: () => tl("Avis", "Reviews"),
	social: () => tl("Réseau social", "Social"),
};

const VERDICT_LABEL: Record<string, () => string> = {
	link: () => tl("Lien vers vous", "Links to you"),
	mention: () => tl("Vous nomme", "Names you"),
	absent: () => tl("Ne vous nomme pas", "Doesn’t name you"),
	unreachable: () => tl("Page illisible", "Page unreadable"),
};

const ACTION_LABEL: Record<string, () => string> = {
	"reply-thread": () =>
		tl(
			"Répondre dans le fil en vous présentant comme la marque : vos concurrents y sont cités, pas vous.",
			"Reply in the thread as the brand: your competitors are named there, you are not.",
		),
	"answer-question": () =>
		tl(
			"Apporter une réponse utile et transparente (en vous présentant) à cette question.",
			"Add a helpful, transparent answer (saying who you are) to this question.",
		),
	"answer-criticism": () =>
		tl(
			"Les réponses des IA qui citent cette page parlent de vous négativement : répondez aux critiques sur place.",
			"AI answers citing this page speak of you negatively: answer the criticism there.",
		),
	"publish-video": () =>
		tl("Publier une vidéo qui répond à la même question.", "Publish a video answering the same question."),
	"pitch-creator": () =>
		tl(
			"Proposer une démonstration au créateur : la vidéo présente vos concurrents.",
			"Offer the creator a demo: the video features your competitors.",
		),
	"ask-reviews": () =>
		tl(
			"Demander à vos clients satisfaits de laisser un avis sur cette plateforme.",
			"Ask happy customers to leave a review on this platform.",
		),
	"answer-reviews": () =>
		tl(
			"Répondre aux avis négatifs, poliment et avec des faits.",
			"Reply to negative reviews, politely and with facts.",
		),
	"keep-up": () => tl("Rien d’urgent : entretenez votre présence.", "Nothing urgent: keep your presence up."),
};

type Snapshot = Awaited<ReturnType<typeof getCommunitiesFn>>;

function SourceList({ snapshot }: { snapshot: Snapshot }) {
	if (!snapshot) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					"Lancez l’analyse : Mentazia lit chaque page citée pour voir si elle vous nomme.",
					"Run the analysis: Mentazia reads each cited page to see whether it names you.",
				)}
			</p>
		);
	}
	if (snapshot.sources.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl("Aucune page communautaire citée sur la période.", "No community page cited over the period.")}
			</p>
		);
	}
	return (
		<ul className="divide-y rounded-lg border">
			{snapshot.sources.map((source) => (
				<li key={source.url} className="space-y-1 p-3 text-sm">
					<div className="flex flex-wrap items-center gap-2">
						<Badge variant="outline">{KIND_LABEL[source.kind]?.() ?? source.kind}</Badge>
						<a
							href={source.url}
							target="_blank"
							rel="noopener noreferrer nofollow"
							className="font-medium underline-offset-2 hover:underline"
						>
							{source.title || source.domain}
						</a>
						<span className="text-muted-foreground">
							{tl(`${source.citations} citations`, `${source.citations} citations`)} ·{" "}
							{source.models.map((model) => getModelMeta(model).label).join(", ")}
						</span>
					</div>
					<p className="text-muted-foreground">
						{VERDICT_LABEL[source.verdict]?.() ?? source.verdict}
						{source.competitors.length > 0
							? ` · ${tl("concurrents nommés :", "competitors named:")} ${source.competitors.join(", ")}`
							: ""}
						{" · "}
						{tl(
							`réponses IA qui la citent : ${source.answers.mentioned}/${source.answers.runs} vous nomment (${source.answers.positive} positives, ${source.answers.negative} négatives)`,
							`AI answers citing it: ${source.answers.mentioned}/${source.answers.runs} name you (${source.answers.positive} positive, ${source.answers.negative} negative)`,
						)}
					</p>
					<p>
						<span className="font-medium">{tl("Action suggérée : ", "Suggested action: ")}</span>
						{ACTION_LABEL[source.action]?.() ?? source.action}
					</p>
				</li>
			))}
		</ul>
	);
}

export function CommunitiesTab({ brandId }: { brandId: string }) {
	const queryClient = useQueryClient();
	const queryKey = ["lab-communities", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getCommunitiesFn({ data: { brandId } }) });
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const refresh = async () => {
		setBusy(true);
		setNotice(null);
		try {
			await refreshCommunitiesFn({ data: { brandId } });
			await queryClient.invalidateQueries({ queryKey });
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};

	if (isPending) return <Skeleton className="h-96 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	return (
		<Card>
			<CardHeader className="flex flex-row items-start justify-between gap-3">
				<div>
					<CardTitle className="text-base">{tl("Ce que les communautés disent", "What Communities Say")}</CardTitle>
					<p className="mt-1 text-sm text-muted-foreground">
						{tl(
							"Les fils, vidéos et pages d’avis que les IA citent dans leurs réponses à vos questions (60 derniers jours). Mentazia ne publie jamais rien à votre place : les actions proposées sont pour vous.",
							"The threads, videos and review pages AI cites in its answers to your questions (last 60 days). Mentazia never posts anything for you: the suggested actions are yours to take.",
						)}
					</p>
				</div>
				<Button type="button" variant="outline" disabled={busy} onClick={refresh}>
					{data ? tl("Actualiser", "Refresh") : tl("Analyser", "Analyze")}
				</Button>
			</CardHeader>
			<CardContent className="space-y-3">
				<NoticeLine notice={notice} />
				<SourceList snapshot={data} />
				{data ? (
					<p className="text-xs text-muted-foreground">
						{tl("Dernière analyse :", "Last analysis:")} {new Date(data.checkedAt).toLocaleString(intlLocale())}
					</p>
				) : null}
			</CardContent>
		</Card>
	);
}
