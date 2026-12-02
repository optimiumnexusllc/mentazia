/**
 * Accompagnement GEO in a brand: the proposed action plan and the request form
 * before a mission; then the mission's progress, the deliverables waiting for
 * the customer's approval, everything else, and the conversation with the team.
 */

import { IconArrowRight, IconExternalLink, IconHourglass, IconPlus } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { deliverableProgress } from "@workspace/lib/geo-services/workflow";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { z } from "zod";
import { ClientDeliverableDialog } from "@/components/geo-services/client-deliverable-dialog";
import { ProgressBar, StatusPill, Timeline } from "@/components/geo-services/parts";
import { RequestForm, SuggestedPlan } from "@/components/geo-services/request-panel";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { formatDate, kindLabel, offerName, quoteLabel } from "@/lib/geo-services-labels";
import { pageHead } from "@/lib/route-head";
import type { DeliverableView, MissionView } from "@/server/geo-services";
import { commentServicesFn, getBrandServicesFn } from "@/server/geo-services-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/geo-services")({
	staticData: { crumb: "Accompagnement GEO" },
	validateSearch: z.object({ mission: z.string().optional() }),
	head: pageHead({ description: "Nos experts rédigent, diffusent et publient pour vous." }),
	component: GeoServicesPage,
});

function GeoServicesPage() {
	const brandId = useBrandId();
	const { mission: missionParam } = Route.useSearch();
	const navigate = Route.useNavigate();
	const queryClient = useQueryClient();
	const [asking, setAsking] = useState(false);
	const queryKey = ["geo-services", "missions", brandId];
	const { data: missions, isPending } = useQuery({
		queryKey,
		queryFn: () => getBrandServicesFn({ data: { brandId } }),
	});
	const refresh = () => queryClient.invalidateQueries({ queryKey });

	const current = missions?.find((mission) => mission.id === missionParam) ?? missions?.[0];
	const showForm = asking || (missions !== undefined && missions.length === 0);

	return (
		<PageHeader
			title="Accompagnement GEO"
			subtitle="Nos experts rédigent, diffusent et publient pour vous. Vous validez tout avant publication."
			infoContent={tl(
				"Mentazia vous dit quoi faire ; l’accompagnement le fait pour vous : pages, relations presse, fiches sur les sites que les IA citent. Chaque livrable vous est soumis avant publication.",
				"Mentazia tells you what to do; our services do it for you: pages, press relations, listings on the sites AI cites. Every deliverable is submitted to you before publishing.",
			)}
		>
			{isPending ? (
				<Skeleton className="h-96 w-full" />
			) : (
				<div className="space-y-6">
					{missions && missions.length > 1 && (
						<div className="flex flex-wrap gap-2">
							{missions.map((mission) => (
								<Button
									key={mission.id}
									size="sm"
									variant={mission.id === current?.id ? "default" : "outline"}
									onClick={() => navigate({ search: { mission: mission.id } })}
								>
									{offerName(mission.offer)} · {formatDate(mission.createdAt)}
								</Button>
							))}
						</div>
					)}
					{current && !asking && <Mission mission={current} onChanged={refresh} />}
					{current && !asking && (
						<Button variant="outline" onClick={() => setAsking(true)}>
							<IconPlus />
							{tl("Nouvelle demande", "New request")}
						</Button>
					)}
					{showForm && (
						<>
							<SuggestedPlan brandId={brandId} />
							<RequestForm
								brandId={brandId}
								onSent={async () => {
									setAsking(false);
									await refresh();
								}}
							/>
						</>
					)}
				</div>
			)}
		</PageHeader>
	);
}

function Mission({ mission, onChanged }: { mission: MissionView; onChanged: () => Promise<void> }) {
	const [openId, setOpenId] = useState<string | null>(null);
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const progress = deliverableProgress(mission.deliverables.map((item) => item.status));
	const toApprove = mission.deliverables.filter((item) => item.status === "client_review");
	const others = mission.deliverables.filter((item) => item.status !== "client_review");
	const open = mission.deliverables.find((item) => item.id === openId) ?? null;
	const titles = new Map(mission.deliverables.map((item) => [item.id, item.title]));
	const missionEvents = mission.events.filter((event) => event.deliverableId === null);
	const quote = quoteLabel(mission.quoteAmount, mission.quoteCurrency);

	const send = async () => {
		setBusy(true);
		setError(null);
		try {
			await commentServicesFn({ data: { requestId: mission.id, deliverableId: null, body: message } });
			setMessage("");
			await onChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="space-y-6">
			<Card>
				<CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
					<div className="space-y-1.5">
						<CardTitle className="text-xl">
							{tl("Offre", "Offer")} {offerName(mission.offer)}
						</CardTitle>
						<CardDescription>
							{tl("Demandée le", "Requested on")} {formatDate(mission.createdAt)}
							{quote ? ` · ${quote}` : ""}
						</CardDescription>
					</div>
					<StatusPill status={mission.status} kind="request" />
				</CardHeader>
				<CardContent className="space-y-4">
					{mission.status === "new" && (
						<p className="flex items-start gap-2 rounded-lg bg-sky-50 p-3 text-sm text-sky-950">
							<IconHourglass className="mt-0.5 size-4 shrink-0" aria-hidden />
							{tl(
								"Demande bien reçue. Un expert l’étudie et vous envoie une proposition sous 1 jour ouvré.",
								"Request received. An expert is reviewing it and will send you a proposal within 1 business day.",
							)}
						</p>
					)}
					{progress.total > 0 && (
						<ProgressBar
							percent={progress.percent}
							label={tl(
								`${progress.published} livrable(s) publié(s) sur ${progress.total}`,
								`${progress.published} of ${progress.total} deliverable(s) published`,
							)}
						/>
					)}
				</CardContent>
			</Card>

			{toApprove.length > 0 && (
				<Card className="border-amber-300">
					<CardHeader>
						<CardTitle>
							{tl("À valider", "To approve")} ({toApprove.length})
						</CardTitle>
						<CardDescription>
							{tl(
								"Rien n’est publié sans votre accord. Relisez, puis validez ou demandez des modifications.",
								"Nothing is published without your approval. Review, then approve or ask for changes.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent className="divide-y">
						{toApprove.map((item) => (
							<DeliverableRow key={item.id} item={item} onOpen={() => setOpenId(item.id)} highlight />
						))}
					</CardContent>
				</Card>
			)}

			{others.length > 0 && (
				<Card>
					<CardHeader>
						<CardTitle>{tl("Livrables", "Deliverables")}</CardTitle>
					</CardHeader>
					<CardContent className="divide-y">
						{others.map((item) => (
							<DeliverableRow key={item.id} item={item} onOpen={() => setOpenId(item.id)} />
						))}
					</CardContent>
				</Card>
			)}

			<Card>
				<CardHeader>
					<CardTitle>{tl("Échanges avec l’équipe", "Messages with the team")}</CardTitle>
				</CardHeader>
				<CardContent className="space-y-4">
					<Timeline events={missionEvents} titles={titles} />
					<div className="space-y-2">
						<Textarea
							aria-label={tl("Votre message", "Your message")}
							rows={3}
							maxLength={3000}
							placeholder={tl("Une question, une précision…", "A question, a detail…")}
							value={message}
							onChange={(event) => setMessage(event.target.value)}
						/>
						{error && (
							<p role="alert" className="text-sm text-destructive">
								{error}
							</p>
						)}
						<Button variant="outline" disabled={busy || message.trim() === ""} onClick={send}>
							{tl("Envoyer", "Send")}
						</Button>
					</div>
				</CardContent>
			</Card>

			<ClientDeliverableDialog
				requestId={mission.id}
				deliverable={open}
				events={mission.events}
				onClose={() => setOpenId(null)}
				onChanged={onChanged}
			/>
		</div>
	);
}

function DeliverableRow({
	item,
	onOpen,
	highlight,
}: {
	item: DeliverableView;
	onOpen: () => void;
	highlight?: boolean;
}) {
	return (
		<div className="flex flex-wrap items-center gap-3 py-3">
			<div className="min-w-0 flex-1">
				<p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{kindLabel(item.kind)}</p>
				<p className="truncate font-medium">{item.title}</p>
				<p className="truncate text-sm text-muted-foreground">
					{item.target}
					{item.dueAt ? ` · ${tl("échéance", "due")} ${formatDate(item.dueAt)}` : ""}
				</p>
			</div>
			<StatusPill status={item.status} kind="deliverable" />
			{item.publishedUrl && (
				<a
					href={item.publishedUrl}
					target="_blank"
					rel="noopener noreferrer"
					className="text-primary"
					aria-label={tl("Voir la page publiée", "See the published page")}
				>
					<IconExternalLink className="size-4" />
				</a>
			)}
			<Button size="sm" variant={highlight ? "default" : "ghost"} onClick={onOpen}>
				{highlight ? tl("Relire", "Review") : tl("Détails", "Details")}
				<IconArrowRight />
			</Button>
		</div>
	);
}
