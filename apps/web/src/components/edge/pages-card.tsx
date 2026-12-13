/**
 * The pages served in their AI version: which ones, their state, and for each
 * the version served next to the newest one, with the differences, to approve,
 * refuse or take out. Nothing reaches AI agents before an admin approves it.
 */

import { IconExternalLink, IconRefresh, IconSparkles } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import type { RevisionView } from "@workspace/lib/edge";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { type FormEvent, useId, useState } from "react";
import { ChangeDiff } from "@/components/apply/change-diff";
import { formatWhen } from "@/components/search-engines/labels";
import {
	addEdgePageFn,
	approveEdgeRevisionFn,
	discoverEdgePagesFn,
	getEdgePageFn,
	listEdgePagesFn,
	refreshAllEdgePagesFn,
	refreshEdgePageFn,
	rejectEdgeRevisionFn,
	removeEdgePageFn,
} from "@/server/edge-fn";
import { pageStatusLabel, readErrorLabel } from "./labels";

const HASH_CHARS = 12;
const STATUS_VARIANTS: Partial<Record<string, "default" | "destructive" | "secondary">> = {
	live: "default",
	"live-update": "secondary",
	review: "secondary",
	error: "destructive",
};

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function RevisionColumn({ title, revision, empty }: { title: string; revision: RevisionView | null; empty: string }) {
	return (
		<section aria-label={title} className="min-w-0 space-y-2">
			<h3 className="text-sm font-semibold">{title}</h3>
			{revision ? (
				<>
					<p className="text-xs text-muted-foreground">
						{tl("Empreinte", "Fingerprint")} {revision.contentHash.slice(0, HASH_CHARS)} ·{" "}
						{tl("page modifiée le", "page changed on")} {formatWhen(revision.sourceChangedAt)} · {revision.words}{" "}
						{tl("mots", "words")} · {revision.facts} {tl("faits", "facts")} · {revision.faqs} {tl("FAQ", "FAQs")}
					</p>
					<pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 text-xs leading-relaxed">
						{revision.markdown}
					</pre>
				</>
			) : (
				<p className="text-sm text-muted-foreground">{empty}</p>
			)}
		</section>
	);
}

function ReviewActions({
	busy,
	waiting,
	onRemove,
	onRefresh,
	onReject,
	onApprove,
}: {
	busy: boolean;
	waiting: RevisionView | null;
	onRemove: () => void;
	onRefresh: () => void;
	onReject: (revisionId: string) => void;
	onApprove: (revisionId: string) => void;
}) {
	return (
		<>
			<Button variant="ghost" disabled={busy} onClick={onRemove}>
				{tl("Retirer la page", "Remove the Page")}
			</Button>
			<Button variant="outline" disabled={busy} onClick={onRefresh}>
				<IconRefresh aria-hidden />
				{tl("Relire la page", "Read the Page Again")}
			</Button>
			{waiting && (
				<>
					<Button variant="outline" disabled={busy} onClick={() => onReject(waiting.id)}>
						{tl("Refuser", "Refuse")}
					</Button>
					<Button disabled={busy} onClick={() => onApprove(waiting.id)}>
						{tl("Valider et servir aux IA", "Approve and Serve to AI")}
					</Button>
				</>
			)}
		</>
	);
}

function MessageLine({ message }: { message: { ok: boolean; text: string } | null }) {
	if (!message) return null;
	return (
		<p
			role={message.ok ? "status" : "alert"}
			className={message.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}
		>
			{message.text}
		</p>
	);
}

function ReviewDialog({
	brandId,
	pageId,
	canManage,
	onClose,
}: {
	brandId: string;
	pageId: string;
	canManage: boolean;
	onClose: () => void;
}) {
	const queryClient = useQueryClient();
	const queryKey = ["edge-page", brandId, pageId];
	const { data, isPending, error } = useQuery({
		queryKey,
		queryFn: () => getEdgePageFn({ data: { brandId, pageId } }),
	});
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

	const act = async (work: () => Promise<string>) => {
		setBusy(true);
		setMessage(null);
		try {
			setMessage({ ok: true, text: await work() });
		} catch (failure) {
			setMessage({ ok: false, text: errorText(failure) });
		} finally {
			setBusy(false);
			await queryClient.invalidateQueries({ queryKey });
			await queryClient.invalidateQueries({ queryKey: ["edge-pages", brandId] });
			await queryClient.invalidateQueries({ queryKey: ["edge-overview", brandId] });
		}
	};

	const latest = data?.latest ?? null;
	const live = data?.live ?? null;
	const waiting = latest?.status === "pending" ? latest : null;

	const refresh = () =>
		act(async () => {
			const { outcome } = await refreshEdgePageFn({ data: { brandId, pageId } });
			return outcome === "new-revision"
				? tl("Nouvelle version prête à valider.", "New version ready to review.")
				: tl("Aucun changement depuis la dernière lecture.", "No change since the last read.");
		});
	const approve = (revisionId: string) =>
		act(async () => {
			await approveEdgeRevisionFn({ data: { brandId, pageId, revisionId } });
			return tl("Version validée : elle est servie aux IA.", "Version approved: it is served to AI.");
		});
	const reject = (revisionId: string) =>
		act(async () => {
			await rejectEdgeRevisionFn({ data: { brandId, pageId, revisionId } });
			return tl("Version refusée.", "Version refused.");
		});
	const remove = () =>
		act(async () => {
			const sure = window.confirm(
				tl(
					"Retirer cette page ? Les IA recevront à nouveau la page normale, et elle ne sera plus relue.",
					"Remove this page? AI will get the normal page again, and it will no longer be read.",
				),
			);
			if (!sure) return tl("Rien n’a changé.", "Nothing changed.");
			await removeEdgePageFn({ data: { brandId, pageId } });
			return tl("Page retirée.", "Page removed.");
		});

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-6xl">
				<DialogHeader>
					<DialogTitle>{data?.page.title || data?.page.path || tl("Page", "Page")}</DialogTitle>
					<DialogDescription>
						{data ? (
							<a
								href={data.page.url}
								target="_blank"
								rel="noopener noreferrer"
								className="inline-flex items-center gap-1 break-all underline underline-offset-4"
							>
								{data.page.url}
								<IconExternalLink className="size-3.5" aria-hidden />
								<span className="sr-only">{tl("(nouvel onglet)", "(new tab)")}</span>
							</a>
						) : null}
					</DialogDescription>
				</DialogHeader>
				{isPending && <Skeleton className="h-64 w-full" />}
				{error && <p className="text-sm text-destructive">{error.message}</p>}
				{data && (
					<div className="space-y-6">
						<div className="grid gap-6 lg:grid-cols-2">
							<RevisionColumn
								title={tl("Servie aujourd’hui aux IA", "Served to AI Today")}
								revision={live}
								empty={tl("Rien n’est servi : aucune version validée.", "Nothing is served: no approved version.")}
							/>
							<RevisionColumn
								title={tl("Nouvelle version à valider", "New Version to Review")}
								revision={waiting}
								empty={tl("Pas de nouvelle version en attente.", "No new version waiting.")}
							/>
						</div>
						{waiting && (
							<section aria-label={tl("Différences", "Differences")} className="space-y-2">
								<h3 className="text-sm font-semibold">{tl("Différences", "Differences")}</h3>
								<ChangeDiff
									changes={[{ label: "Markdown", before: live?.markdown ?? null, after: waiting.markdown }]}
								/>
							</section>
						)}
					</div>
				)}
				<MessageLine message={message} />
				<DialogFooter className="flex-wrap gap-2">
					<Button variant="outline" onClick={onClose}>
						{tl("Fermer", "Close")}
					</Button>
					{canManage && data && data.page.status !== "removed" && (
						<ReviewActions
							busy={busy}
							waiting={waiting}
							onRemove={remove}
							onRefresh={refresh}
							onReject={reject}
							onApprove={approve}
						/>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function AddPage({ brandId, onAdded }: { brandId: string; onAdded: () => void }) {
	const inputId = useId();
	const [url, setUrl] = useState("");
	const [error, setError] = useState<string | null>(null);
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setError(null);
		try {
			await addEdgePageFn({ data: { brandId, url } });
			setUrl("");
			onAdded();
		} catch (failure) {
			setError(errorText(failure));
		}
	};
	return (
		<form onSubmit={submit} className="flex flex-wrap items-end gap-2">
			<div className="space-y-1">
				<Label htmlFor={inputId}>{tl("Ajouter une page", "Add a Page")}</Label>
				<Input
					id={inputId}
					type="url"
					required
					placeholder="https://www.exemple.com/tarifs"
					value={url}
					onChange={(event) => setUrl(event.target.value)}
					className="w-80 max-w-full"
				/>
			</div>
			<Button type="submit" variant="outline">
				{tl("Ajouter", "Add")}
			</Button>
			{error && (
				<p role="alert" className="w-full text-sm text-destructive">
					{error}
				</p>
			)}
		</form>
	);
}

export function EdgePagesCard({
	brandId,
	canManage,
	verified,
	hasSite,
}: {
	brandId: string;
	canManage: boolean;
	verified: boolean;
	hasSite: boolean;
}) {
	const queryClient = useQueryClient();
	const queryKey = ["edge-pages", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => listEdgePagesFn({ data: { brandId } }) });
	const [open, setOpen] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const refresh = () => queryClient.invalidateQueries({ queryKey });

	const act = async (work: () => Promise<string>) => {
		setBusy(true);
		setMessage(null);
		try {
			setMessage({ ok: true, text: await work() });
		} catch (failure) {
			setMessage({ ok: false, text: errorText(failure) });
		} finally {
			setBusy(false);
			await refresh();
		}
	};
	const discover = () =>
		act(async () => {
			const { added } = await discoverEdgePagesFn({ data: { brandId } });
			return tl(
				`${added} page(s) ajoutée(s). Relisez-les, puis validez chaque version.`,
				`${added} page(s) added. Read them, then approve each version.`,
			);
		});
	const readAll = () =>
		act(async () => {
			await refreshAllEdgePagesFn({ data: { brandId } });
			return tl(
				"Lecture lancée en arrière-plan : les nouvelles versions apparaîtront ici, à valider.",
				"Reading started in the background: new versions will appear here, to review.",
			);
		});

	const visible = (data ?? []).filter((page) => page.status !== "removed");
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Pages servies en version IA", "Pages Served in AI Version")}</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Pour chaque page, Mentazia lit le texte publié, le met en Markdown propre et y ajoute vos faits officiels et les réponses FAQ validées du Kit, sans rien inventer. Chaque nouvelle version attend votre validation ; la page est relue chaque nuit.",
						"For each page, Mentazia reads the published text, turns it into clean Markdown and adds your official facts and the FAQ answers approved in the Kit, inventing nothing. Each new version waits for your approval; the page is read again every night.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{canManage && hasSite && verified && (
					<div className="flex flex-wrap items-end gap-4">
						<Button disabled={busy} onClick={discover}>
							<IconSparkles aria-hidden />
							{tl("Proposer mes pages importantes", "Suggest My Key Pages")}
						</Button>
						<Button variant="outline" disabled={busy || !visible.length} onClick={readAll}>
							<IconRefresh aria-hidden />
							{tl("Relire toutes les pages", "Read All Pages Again")}
						</Button>
						<AddPage brandId={brandId} onAdded={() => void refresh()} />
					</div>
				)}
				<MessageLine message={message} />
				{isPending && <Skeleton className="h-40 w-full" />}
				{error && <p className="text-sm text-destructive">{error.message}</p>}
				{data && !visible.length && (
					<p className="text-sm text-muted-foreground">
						{tl("Aucune page suivie pour l’instant.", "No page followed yet.")}
					</p>
				)}
				{visible.length > 0 && (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Page", "Page")}</TableHead>
								<TableHead>{tl("État", "Status")}</TableHead>
								<TableHead className="text-right">{tl("Mots", "Words")}</TableHead>
								<TableHead>{tl("Dernière lecture", "Last Read")}</TableHead>
								<TableHead>
									<span className="sr-only">{tl("Actions", "Actions")}</span>
								</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{visible.map((page) => (
								<TableRow key={page.id}>
									<TableCell className="max-w-xs">
										<p className="truncate font-mono text-xs">{page.path}</p>
										{page.title && <p className="truncate text-xs text-muted-foreground">{page.title}</p>}
									</TableCell>
									<TableCell>
										<Badge variant={STATUS_VARIANTS[page.status] ?? "outline"}>{pageStatusLabel(page.status)}</Badge>
										{page.status === "error" && (
											<p className="mt-1 text-xs text-muted-foreground">{readErrorLabel(page.lastError)}</p>
										)}
									</TableCell>
									<TableCell className="text-right tabular-nums">{page.words ?? "—"}</TableCell>
									<TableCell className="text-xs">{formatWhen(page.lastFetchedAt)}</TableCell>
									<TableCell className="text-right">
										<Button variant="outline" size="sm" onClick={() => setOpen(page.id)}>
											{tl("Examiner", "Review")}
											<span className="sr-only"> {page.path}</span>
										</Button>
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				)}
				{open && <ReviewDialog brandId={brandId} pageId={open} canManage={canManage} onClose={() => setOpen(null)} />}
			</CardContent>
		</Card>
	);
}
