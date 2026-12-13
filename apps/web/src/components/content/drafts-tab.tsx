/**
 * The drafts and their editor: Markdown with a preview that renders no HTML,
 * the facts to check, exports, WordPress and the GEO services team.
 */

import {
	IconArrowLeft,
	IconBrandWordpress,
	IconCopy,
	IconDeviceFloppy,
	IconDownload,
	IconSend,
	IconTrash,
} from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { Textarea } from "@workspace/ui/components/textarea";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { formatWhen } from "@/components/search-engines/labels";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import {
	attachContentDraftFn,
	deleteContentDraftFn,
	exportContentDraftFn,
	getAttachableDeliverablesFn,
	getContentDraftFn,
	listContentDraftsFn,
	pushContentDraftFn,
	updateContentDraftFn,
} from "@/server/content-fn";
import { type ContentStatus, downloadText, kindLabel, STATUS_STYLES, statusLabel, wordpressMessage } from "./labels";
import type { ContentOverview } from "./types";

const STATUSES: ContentStatus[] = ["draft", "review", "published"];
const META_MAX = 320;
const TITLE_MAX = 200;

function StatusBadge({ status }: { status: string }) {
	return (
		<span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLES[status])}>
			{statusLabel(status)}
		</span>
	);
}

/** react-markdown renders no raw HTML, and drops unsafe link protocols. */
function Preview({ markdown }: { markdown: string }) {
	return (
		<div className="prose prose-sm max-w-none rounded-lg border p-4">
			<ReactMarkdown
				remarkPlugins={[remarkGfm]}
				components={{
					a: ({ href, children }) => (
						<a href={href} target="_blank" rel="noopener noreferrer">
							{children}
						</a>
					),
					img: () => null,
				}}
			>
				{markdown}
			</ReactMarkdown>
		</div>
	);
}

function useRun() {
	const [busy, setBusy] = useState<string | null>(null);
	const [notice, setNotice] = useState<Notice>(null);
	const run = async (name: string, work: () => Promise<Notice>) => {
		setBusy(name);
		setNotice(null);
		try {
			setNotice(await work());
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(null);
		}
	};
	return { busy, notice, run };
}

type Draft = Awaited<ReturnType<typeof getContentDraftFn>>;

function Deliverables({
	brandId,
	draft,
	onChanged,
}: {
	brandId: string;
	draft: Draft;
	onChanged: () => Promise<void>;
}) {
	const { data } = useQuery({
		queryKey: ["content-deliverables", brandId],
		queryFn: () => getAttachableDeliverablesFn({ data: { brandId } }),
	});
	const [choice, setChoice] = useState<string>("");
	const { busy, notice, run } = useRun();
	if (!data || data.length === 0) return null;
	const items = Object.fromEntries(data.map((row) => [row.id, row.title]));
	return (
		<div className="space-y-2 rounded-lg border p-3">
			<Label htmlFor="deliverable">{tl("Confier à l’Accompagnement GEO", "Hand Over to GEO Services")}</Label>
			<p className="text-xs text-muted-foreground">
				{tl(
					"Le brouillon est envoyé à l’équipe comme commentaire du livrable choisi.",
					"The draft is sent to the team as a comment on the chosen deliverable.",
				)}
			</p>
			<div className="flex flex-wrap gap-2">
				<Select items={items} value={choice} onValueChange={(value) => setChoice(String(value))}>
					<SelectTrigger id="deliverable" className="w-72">
						<SelectValue placeholder={tl("Choisir un livrable", "Choose a deliverable")} />
					</SelectTrigger>
					<SelectContent>
						{data.map((row) => (
							<SelectItem key={row.id} value={row.id}>
								{row.title}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Button
					variant="outline"
					disabled={!choice || busy !== null}
					onClick={() =>
						run("attach", async () => {
							const result = await attachContentDraftFn({ data: { brandId, id: draft.id, deliverableId: choice } });
							await onChanged();
							return result.ok
								? { ok: true, text: tl("Brouillon transmis à l’équipe.", "Draft handed to the team.") }
								: { ok: false, text: result.message };
						})
					}
				>
					<IconSend />
					{tl("Envoyer", "Send")}
				</Button>
			</div>
			<NoticeLine notice={notice} />
		</div>
	);
}

function DraftActions({
	brandId,
	draft,
	markdown,
	overview,
	onChanged,
	onDeleted,
}: {
	brandId: string;
	draft: Draft;
	markdown: string;
	overview: ContentOverview;
	onChanged: () => Promise<void>;
	onDeleted: () => Promise<void>;
}) {
	const { busy, notice, run } = useRun();
	const wordpressReady = Boolean(overview.wordpress.siteUrl && overview.wordpress.hasPassword);
	const download = (format: "markdown" | "html") =>
		run(format, async () => {
			const file = await exportContentDraftFn({ data: { brandId, id: draft.id, format } });
			downloadText(file.fileName, file.mime, file.content);
			return null;
		});
	return (
		<div className="space-y-3">
			<div className="flex flex-wrap gap-2">
				<Button
					variant="outline"
					onClick={() =>
						run("copy", async () => {
							await navigator.clipboard.writeText(markdown);
							return { ok: true, text: tl("Markdown copié.", "Markdown copied.") };
						})
					}
				>
					<IconCopy />
					{tl("Copier le Markdown", "Copy Markdown")}
				</Button>
				<Button variant="outline" onClick={() => download("markdown")} disabled={busy !== null}>
					<IconDownload />
					Markdown
				</Button>
				<Button variant="outline" onClick={() => download("html")} disabled={busy !== null}>
					<IconDownload />
					HTML
				</Button>
				<Button
					variant="outline"
					disabled={!wordpressReady || busy !== null}
					title={wordpressReady ? undefined : tl("Reliez WordPress dans Réglages.", "Link WordPress in Settings.")}
					onClick={() =>
						run("wordpress", async () => {
							const result = await pushContentDraftFn({ data: { brandId, id: draft.id } });
							await onChanged();
							return result.ok
								? {
										ok: true,
										text: tl(
											"Envoyé en brouillon sur WordPress : relisez-le et publiez-le depuis WordPress.",
											"Sent as a draft to WordPress: review and publish it from WordPress.",
										),
									}
								: { ok: false, text: wordpressMessage(result.code) };
						})
					}
				>
					<IconBrandWordpress />
					{draft.wordpressPostId
						? tl("Mettre à jour le brouillon WordPress", "Update WordPress Draft")
						: tl("Envoyer sur WordPress", "Send to WordPress")}
				</Button>
				<Button
					variant="ghost"
					className="text-destructive"
					disabled={busy !== null}
					onClick={() => {
						if (!window.confirm(tl("Supprimer ce brouillon ?", "Delete this draft?"))) return;
						run("delete", async () => {
							await deleteContentDraftFn({ data: { brandId, id: draft.id } });
							await onDeleted();
							return null;
						});
					}}
				>
					<IconTrash />
					{tl("Supprimer", "Delete")}
				</Button>
			</div>
			{draft.wordpressLink && (
				<p className="text-sm text-muted-foreground">
					{tl("Brouillon WordPress :", "WordPress draft:")}{" "}
					<a href={draft.wordpressLink} target="_blank" rel="noopener noreferrer" className="underline">
						{draft.wordpressLink}
					</a>{" "}
					({formatWhen(draft.wordpressPushedAt)})
				</p>
			)}
			<NoticeLine notice={notice} />
		</div>
	);
}

function DraftEditor({
	brandId,
	draftId,
	overview,
	onBack,
}: {
	brandId: string;
	draftId: string;
	overview: ContentOverview;
	onBack: () => void;
}) {
	const queryClient = useQueryClient();
	const queryKey = ["content-draft", brandId, draftId];
	const { data: draft, isPending } = useQuery({
		queryKey,
		queryFn: () => getContentDraftFn({ data: { brandId, id: draftId } }),
	});
	const [title, setTitle] = useState("");
	const [meta, setMeta] = useState("");
	const [markdown, setMarkdown] = useState("");
	const [status, setStatus] = useState<ContentStatus>("draft");
	const { busy, notice, run } = useRun();
	useEffect(() => {
		if (!draft) return;
		setTitle(draft.title);
		setMeta(draft.metaDescription);
		setMarkdown(draft.markdown);
		setStatus(draft.status);
	}, [draft]);
	const refresh = async () => {
		await queryClient.invalidateQueries({ queryKey });
		await queryClient.invalidateQueries({ queryKey: ["content-drafts", brandId] });
	};
	if (isPending || !draft) return <Skeleton className="h-96 w-full" />;
	const dirty =
		title !== draft.title || meta !== draft.metaDescription || markdown !== draft.markdown || status !== draft.status;
	const statusItems = Object.fromEntries(STATUSES.map((value) => [value, statusLabel(value)]));
	return (
		<Card>
			<CardHeader className="space-y-2">
				<Button variant="ghost" size="sm" className="w-fit" onClick={onBack}>
					<IconArrowLeft />
					{tl("Tous les brouillons", "All Drafts")}
				</Button>
				<div className="flex flex-wrap items-center gap-2">
					<Badge variant="secondary">{kindLabel(draft.kind)}</Badge>
					<StatusBadge status={draft.status} />
				</div>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="grid gap-4 md:grid-cols-[1fr_auto]">
					<div className="space-y-1.5">
						<Label htmlFor="draft-title">{tl("Titre", "Title")}</Label>
						<Input id="draft-title" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="draft-status">{tl("Statut", "Status")}</Label>
						<Select items={statusItems} value={status} onValueChange={(value) => setStatus(value as ContentStatus)}>
							<SelectTrigger id="draft-status" className="w-40">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{STATUSES.map((value) => (
									<SelectItem key={value} value={value}>
										{statusLabel(value)}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="draft-meta">{tl("Méta-description", "Meta Description")}</Label>
					<Input id="draft-meta" value={meta} maxLength={META_MAX} onChange={(e) => setMeta(e.target.value)} />
				</div>
				<Tabs defaultValue="write" className="gap-3">
					<TabsList>
						<TabsTrigger value="write">{tl("Écrire", "Write")}</TabsTrigger>
						<TabsTrigger value="preview">{tl("Aperçu", "Preview")}</TabsTrigger>
					</TabsList>
					<TabsContent value="write">
						<Label htmlFor="draft-markdown" className="sr-only">
							Markdown
						</Label>
						<Textarea
							id="draft-markdown"
							rows={24}
							className="font-mono text-sm"
							value={markdown}
							onChange={(e) => setMarkdown(e.target.value)}
						/>
					</TabsContent>
					<TabsContent value="preview">
						<Preview markdown={markdown} />
					</TabsContent>
				</Tabs>
				<p className="text-xs text-muted-foreground">
					{tl(
						"La section « Questions fréquentes » (un titre ### par question) devient des données structurées FAQPage (JSON-LD) à l’export HTML et sur WordPress.",
						"The “Frequently Asked Questions” section (one ### heading per question) becomes FAQPage structured data (JSON-LD) in the HTML export and on WordPress.",
					)}
				</p>
				{draft.factsToCheck.length > 0 && (
					<div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
						<p className="text-sm font-semibold text-amber-900">
							{tl("À vérifier avant publication", "To Check Before Publishing")}
						</p>
						<ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-amber-900">
							{draft.factsToCheck.map((fact) => (
								<li key={fact}>{fact}</li>
							))}
						</ul>
					</div>
				)}
				<div className="flex flex-wrap items-center gap-3">
					<Button
						disabled={!dirty || busy !== null}
						onClick={() =>
							run("save", async () => {
								await updateContentDraftFn({
									data: { brandId, id: draft.id, title, metaDescription: meta, markdown, status },
								});
								await refresh();
								return { ok: true, text: tl("Enregistré.", "Saved.") };
							})
						}
					>
						<IconDeviceFloppy />
						{tl("Enregistrer", "Save")}
					</Button>
					{dirty && (
						<span className="text-sm text-muted-foreground">
							{tl("Modifications non enregistrées", "Unsaved changes")}
						</span>
					)}
					<NoticeLine notice={notice} />
				</div>
				<DraftActions
					brandId={brandId}
					draft={draft}
					markdown={markdown}
					overview={overview}
					onChanged={refresh}
					onDeleted={async () => {
						await queryClient.invalidateQueries({ queryKey: ["content-drafts", brandId] });
						onBack();
					}}
				/>
				<Deliverables brandId={brandId} draft={draft} onChanged={refresh} />
			</CardContent>
		</Card>
	);
}

export function DraftsTab({
	brandId,
	overview,
	selected,
	onSelect,
}: {
	brandId: string;
	overview: ContentOverview;
	selected: string | null;
	onSelect: (id: string | null) => void;
}) {
	const { data, isPending } = useQuery({
		queryKey: ["content-drafts", brandId],
		queryFn: () => listContentDraftsFn({ data: { brandId } }),
	});
	if (selected) {
		return <DraftEditor brandId={brandId} draftId={selected} overview={overview} onBack={() => onSelect(null)} />;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Brouillons", "Drafts")}</CardTitle>
				<CardDescription>
					{tl(
						"Relisez chaque brouillon et vérifiez les faits signalés avant de le publier.",
						"Review each draft and check the flagged facts before publishing it.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{isPending && <Skeleton className="h-32 w-full" />}
				{data && data.length === 0 && (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Aucun brouillon. Choisissez un contenu à créer dans l’onglet « À créer ».",
							"No drafts yet. Choose content to create in the “To Create” tab.",
						)}
					</p>
				)}
				{data && data.length > 0 && (
					<div className="overflow-x-auto rounded-lg border">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>{tl("Titre", "Title")}</TableHead>
									<TableHead>{tl("Type", "Type")}</TableHead>
									<TableHead>{tl("Statut", "Status")}</TableHead>
									<TableHead>WordPress</TableHead>
									<TableHead>{tl("Modifié", "Updated")}</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{data.map((draft) => (
									<TableRow key={draft.id}>
										<TableCell className="max-w-96 whitespace-normal">
											<button
												type="button"
												className="text-left font-medium underline-offset-4 hover:underline"
												onClick={() => onSelect(draft.id)}
											>
												{draft.title}
											</button>
										</TableCell>
										<TableCell>{kindLabel(draft.kind)}</TableCell>
										<TableCell>
											<StatusBadge status={draft.status} />
										</TableCell>
										<TableCell className="text-sm">{draft.wordpressPushedAt ? tl("Envoyé", "Sent") : "—"}</TableCell>
										<TableCell className="text-sm text-muted-foreground">{formatWhen(draft.updatedAt)}</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
