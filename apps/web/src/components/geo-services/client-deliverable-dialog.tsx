/**
 * A deliverable as the customer sees it: the brief, the text to approve, its
 * history, and the two answers they can give. Nothing is published before
 * they approve.
 */

import { IconExternalLink } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog";
import { Label } from "@workspace/ui/components/label";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { StatusPill, Timeline } from "@/components/geo-services/parts";
import { ResponseMarkdown } from "@/components/response-markdown";
import { formatDate, kindLabel } from "@/lib/geo-services-labels";
import type { DeliverableView, EventView } from "@/server/geo-services";
import { answerDeliverableFn, commentServicesFn } from "@/server/geo-services-fn";

export function ClientDeliverableDialog({
	requestId,
	deliverable,
	events,
	onClose,
	onChanged,
}: {
	requestId: string;
	deliverable: DeliverableView | null;
	events: EventView[];
	onClose: () => void;
	onChanged: () => Promise<void>;
}) {
	const [comment, setComment] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	if (!deliverable) return null;
	const own = events.filter((event) => event.deliverableId === deliverable.id);
	const titles = new Map([[deliverable.id, deliverable.title]]);
	const reviewing = deliverable.status === "client_review";

	const act = async (work: () => Promise<unknown>) => {
		setBusy(true);
		setError(null);
		try {
			await work();
			setComment("");
			await onChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
				<DialogHeader>
					<div className="flex flex-wrap items-center gap-2">
						<span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							{kindLabel(deliverable.kind)}
						</span>
						<StatusPill status={deliverable.status} kind="deliverable" />
					</div>
					<DialogTitle className="text-xl">{deliverable.title}</DialogTitle>
					<DialogDescription>
						{deliverable.target ? `${tl("Cible", "Target")} : ${deliverable.target}` : null}
						{deliverable.dueAt ? ` · ${tl("Échéance", "Due")} : ${formatDate(deliverable.dueAt)}` : null}
					</DialogDescription>
				</DialogHeader>

				{deliverable.brief && (
					<section className="space-y-1">
						<h3 className="text-sm font-semibold">{tl("Pourquoi ce livrable", "Why this deliverable")}</h3>
						<p className="text-sm whitespace-pre-wrap text-muted-foreground">{deliverable.brief}</p>
					</section>
				)}

				{deliverable.publishedUrl && (
					<a
						href={deliverable.publishedUrl}
						target="_blank"
						rel="noopener noreferrer"
						className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-4"
					>
						<IconExternalLink className="size-4" aria-hidden />
						{tl("Voir la page publiée", "See the published page")}
					</a>
				)}

				{deliverable.draft ? (
					<section className="space-y-2">
						<h3 className="text-sm font-semibold">
							{reviewing ? tl("Texte à valider", "Text to approve") : tl("Texte", "Text")}
						</h3>
						<div className="max-h-[45vh] overflow-y-auto rounded-lg border bg-muted/30 p-4">
							<ResponseMarkdown>{deliverable.draft}</ResponseMarkdown>
						</div>
					</section>
				) : (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Le texte apparaîtra ici quand l’équipe vous l’enverra pour validation.",
							"The text will appear here when the team sends it for your approval.",
						)}
					</p>
				)}

				{deliverable.approvedAt && (
					<p className="text-sm text-muted-foreground">
						{tl("Validé le", "Approved on")} {formatDate(deliverable.approvedAt, true)}
						{deliverable.approvedBy ? ` · ${deliverable.approvedBy}` : ""}
					</p>
				)}

				<section className="space-y-2">
					<Label htmlFor="deliverable-comment">
						{reviewing
							? tl(
									"Votre réponse (obligatoire pour demander des modifications)",
									"Your answer (required to ask for changes)",
								)
							: tl("Écrire à l’équipe", "Write to the team")}
					</Label>
					<Textarea
						id="deliverable-comment"
						rows={3}
						maxLength={3000}
						value={comment}
						onChange={(event) => setComment(event.target.value)}
					/>
					{error && (
						<p role="alert" className="text-sm text-destructive">
							{error}
						</p>
					)}
					<AnswerButtons
						reviewing={reviewing}
						busy={busy}
						hasComment={comment.trim() !== ""}
						onApprove={() =>
							act(() => answerDeliverableFn({ data: { deliverableId: deliverable.id, to: "approved", comment } }))
						}
						onChanges={() =>
							act(() =>
								answerDeliverableFn({ data: { deliverableId: deliverable.id, to: "changes_requested", comment } }),
							)
						}
						onSend={() =>
							act(() => commentServicesFn({ data: { requestId, deliverableId: deliverable.id, body: comment } }))
						}
					/>
				</section>

				<section className="space-y-3 border-t pt-4">
					<h3 className="text-sm font-semibold">{tl("Historique", "History")}</h3>
					<Timeline events={own} titles={titles} />
				</section>
			</DialogContent>
		</Dialog>
	);
}

function AnswerButtons({
	reviewing,
	busy,
	hasComment,
	onApprove,
	onChanges,
	onSend,
}: {
	reviewing: boolean;
	busy: boolean;
	hasComment: boolean;
	onApprove: () => void;
	onChanges: () => void;
	onSend: () => void;
}) {
	if (!reviewing) {
		return (
			<Button variant="outline" disabled={busy || !hasComment} onClick={onSend}>
				{tl("Envoyer", "Send")}
			</Button>
		);
	}
	return (
		<div className="flex flex-wrap gap-2">
			<Button disabled={busy} onClick={onApprove}>
				{tl("Valider pour publication", "Approve for publishing")}
			</Button>
			<Button variant="outline" disabled={busy || !hasComment} onClick={onChanges}>
				{tl("Demander des modifications", "Ask for changes")}
			</Button>
		</div>
	);
}
