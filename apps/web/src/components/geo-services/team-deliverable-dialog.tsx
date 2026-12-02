/**
 * The team's editor for one deliverable: brief, the text to submit (Markdown,
 * with a preview), and only the status moves the workflow allows from here.
 */

import { DELIVERABLE_KINDS } from "@workspace/config/geo-services";
import { tl } from "@workspace/i18n";
import { nextDeliverableStatuses } from "@workspace/lib/geo-services/workflow";
import { Button } from "@workspace/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Textarea } from "@workspace/ui/components/textarea";
import { useEffect, useState } from "react";
import { StatusPill, Timeline } from "@/components/geo-services/parts";
import { ResponseMarkdown } from "@/components/response-markdown";
import { fromLocalInput, toLocalInput } from "@/lib/datetime-local";
import { deliverableActionLabel, formatDate, lang } from "@/lib/geo-services-labels";
import type { DeliverableView, EventView } from "@/server/geo-services";
import { editServiceDeliverableFn, moveServiceDeliverableFn } from "@/server/geo-services-fn";

export function TeamDeliverableDialog({
	deliverable,
	events,
	onClose,
	onChanged,
}: {
	deliverable: DeliverableView | null;
	events: EventView[];
	onClose: () => void;
	onChanged: () => Promise<void>;
}) {
	const [form, setForm] = useState({ kind: "", title: "", target: "", brief: "", draft: "", dueAt: "" });
	const [preview, setPreview] = useState(false);
	const [publishedUrl, setPublishedUrl] = useState("");
	const [comment, setComment] = useState("");
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

	useEffect(() => {
		if (!deliverable) return;
		setForm({
			kind: deliverable.kind,
			title: deliverable.title,
			target: deliverable.target,
			brief: deliverable.brief,
			draft: deliverable.draft,
			dueAt: toLocalInput(deliverable.dueAt),
		});
		setPublishedUrl(deliverable.publishedUrl);
	}, [deliverable]);
	// A new deliverable opened clears the last message; a refresh of the same one keeps it.
	const openedId = deliverable?.id;
	useEffect(() => {
		if (openedId) setNotice(null);
	}, [openedId]);

	if (!deliverable) return null;
	const locked = deliverable.status === "approved" || deliverable.status === "published";
	const dirty =
		form.kind !== deliverable.kind ||
		form.title !== deliverable.title ||
		form.target !== deliverable.target ||
		form.brief !== deliverable.brief ||
		form.draft !== deliverable.draft ||
		form.dueAt !== toLocalInput(deliverable.dueAt);
	const moves = nextDeliverableStatuses("team", deliverable.status);
	const own = events.filter((event) => event.deliverableId === deliverable.id);

	const run = async (work: () => Promise<unknown>, ok: string) => {
		setBusy(true);
		setNotice(null);
		try {
			await work();
			setComment("");
			setNotice({ ok: true, text: ok });
			await onChanged();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};

	const save = () =>
		editServiceDeliverableFn({
			data: {
				id: deliverable.id,
				kind: form.kind,
				title: form.title,
				target: form.target,
				brief: form.brief,
				...(locked ? {} : { draft: form.draft }),
				dueAt: fromLocalInput(form.dueAt),
			},
		});

	const move = async (to: string) => {
		// Unsaved text goes with the move, so the customer reviews what is on screen.
		if (dirty) await save();
		await moveServiceDeliverableFn({
			data: { id: deliverable.id, to: to as never, publishedUrl, comment: comment || undefined },
		});
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
				<DialogHeader>
					<div className="flex items-center gap-2">
						<StatusPill status={deliverable.status} kind="deliverable" />
						{deliverable.origin === "suggested" && (
							<span className="text-xs text-muted-foreground">
								{tl("Proposé par Mentazia", "Proposed by Mentazia")}
							</span>
						)}
					</div>
					<DialogTitle>{deliverable.title}</DialogTitle>
					<DialogDescription>
						{tl("Mis à jour le", "Updated on")} {formatDate(deliverable.updatedAt, true)}
						{deliverable.approvedBy ? ` · ${tl("validé par", "approved by")} ${deliverable.approvedBy}` : ""}
					</DialogDescription>
				</DialogHeader>

				<div className="grid gap-4 sm:grid-cols-2">
					<div className="space-y-2">
						<Label htmlFor="d-kind">{tl("Type", "Type")}</Label>
						<select
							id="d-kind"
							className="h-9 w-full rounded-md border bg-background px-3 text-sm"
							value={form.kind}
							onChange={(event) => setForm({ ...form, kind: event.target.value })}
						>
							{DELIVERABLE_KINDS.map((kind) => (
								<option key={kind.id} value={kind.id}>
									{kind.label[lang()]}
								</option>
							))}
						</select>
					</div>
					<div className="space-y-2">
						<Label htmlFor="d-due">{tl("Échéance", "Due date")}</Label>
						<Input
							id="d-due"
							type="datetime-local"
							value={form.dueAt}
							onChange={(event) => setForm({ ...form, dueAt: event.target.value })}
						/>
					</div>
					<div className="space-y-2 sm:col-span-2">
						<Label htmlFor="d-title">{tl("Titre", "Title")}</Label>
						<Input
							id="d-title"
							value={form.title}
							maxLength={200}
							onChange={(event) => setForm({ ...form, title: event.target.value })}
						/>
					</div>
					<div className="space-y-2 sm:col-span-2">
						<Label htmlFor="d-target">{tl("Cible (site, page ou question)", "Target (site, page or question)")}</Label>
						<Input
							id="d-target"
							value={form.target}
							maxLength={500}
							onChange={(event) => setForm({ ...form, target: event.target.value })}
						/>
					</div>
					<div className="space-y-2 sm:col-span-2">
						<Label htmlFor="d-brief">{tl("Brief (visible par le client)", "Brief (seen by the customer)")}</Label>
						<Textarea
							id="d-brief"
							rows={3}
							value={form.brief}
							onChange={(event) => setForm({ ...form, brief: event.target.value })}
						/>
					</div>
				</div>

				<section className="space-y-2">
					<div className="flex items-center justify-between">
						<Label htmlFor="d-draft">{tl("Texte à faire valider (Markdown)", "Text for approval (Markdown)")}</Label>
						<Button type="button" size="sm" variant="ghost" onClick={() => setPreview(!preview)}>
							{preview ? tl("Modifier", "Edit") : tl("Aperçu", "Preview")}
						</Button>
					</div>
					{locked && (
						<p className="text-xs text-muted-foreground">
							{tl(
								"Validé par le client : le texte est verrouillé. Repassez-le « en rédaction » pour le modifier ; il faudra alors une nouvelle validation.",
								"Approved by the customer: the text is locked. Move it back to “in progress” to change it; it will need approval again.",
							)}
						</p>
					)}
					{preview ? (
						<div className="max-h-[50vh] overflow-y-auto rounded-lg border bg-muted/30 p-4">
							<ResponseMarkdown>{form.draft || "_—_"}</ResponseMarkdown>
						</div>
					) : (
						<Textarea
							id="d-draft"
							rows={14}
							className="font-mono text-sm"
							readOnly={locked}
							value={form.draft}
							onChange={(event) => setForm({ ...form, draft: event.target.value })}
						/>
					)}
				</section>

				<section className="space-y-3 rounded-lg border p-4">
					<h3 className="text-sm font-semibold">{tl("Avancement", "Progress")}</h3>
					{moves.includes("published") && (
						<div className="space-y-2">
							<Label htmlFor="d-url">{tl("Adresse de la page publiée", "Published page address")}</Label>
							<Input
								id="d-url"
								type="url"
								placeholder="https://"
								value={publishedUrl}
								onChange={(event) => setPublishedUrl(event.target.value)}
							/>
						</div>
					)}
					<div className="space-y-2">
						<Label htmlFor="d-comment">
							{tl("Message au client (facultatif, envoyé par e-mail)", "Message to the customer (optional, emailed)")}
						</Label>
						<Textarea id="d-comment" rows={2} value={comment} onChange={(event) => setComment(event.target.value)} />
					</div>
					{notice && (
						<p role="status" className={notice.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
							{notice.text}
						</p>
					)}
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" disabled={busy || !dirty} onClick={() => run(save, tl("Enregistré.", "Saved."))}>
							{tl("Enregistrer", "Save")}
						</Button>
						{moves.map((to) => (
							<Button
								key={to}
								variant={to === "cancelled" ? "ghost" : "default"}
								disabled={busy}
								onClick={() => run(() => move(to), tl("Statut mis à jour.", "Status updated."))}
							>
								{deliverableActionLabel(to)}
							</Button>
						))}
					</div>
				</section>

				<section className="space-y-3 border-t pt-4">
					<h3 className="text-sm font-semibold">{tl("Historique", "History")}</h3>
					<Timeline events={own} titles={new Map([[deliverable.id, deliverable.title]])} />
				</section>
			</DialogContent>
		</Dialog>
	);
}
