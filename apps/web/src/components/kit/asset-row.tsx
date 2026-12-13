/**
 * One ready-to-use asset: what it is, whether it can go on the site as is, and
 * the ways to use it (apply, copy, download, edit, have it written in full).
 */

import { IconCheck, IconCopy, IconDownload, IconPencil, IconSparkles, IconX } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { KitAssetStatus } from "@workspace/lib/db/schema-kit";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@workspace/ui/components/dialog";
import { Textarea } from "@workspace/ui/components/textarea";
import { createContext, useContext, useEffect, useState } from "react";
import { ApplyAssetButton } from "@/components/apply/apply-button";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { dismissKitAssetFn, draftKitPageFn, editKitAssetFn } from "@/server/kit-fn";
import { assetFileName, assetText, editableText, editedPayload, type KitAsset, kindLabel } from "./types";

const COPIED_MS = 2000;
const EDITOR_ROWS = 18;

function download(asset: KitAsset) {
	const blob = new Blob([assetText(asset)], { type: "text/plain;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = assetFileName(asset);
	link.click();
	URL.revokeObjectURL(url);
}

function StatusBadge({ asset }: { asset: KitAsset }) {
	if (asset.modifiedSinceApplied) {
		return (
			<Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">
				<IconPencil aria-hidden className="size-3" />
				{tl("Modifié depuis l’application", "Edited Since Applied")}
			</Badge>
		);
	}
	if (asset.status === "applied") {
		return (
			<Badge className="bg-emerald-50 text-emerald-800">
				<IconCheck aria-hidden className="size-3" />
				{tl("Appliqué", "Applied")}
			</Badge>
		);
	}
	if (asset.status === "failed") return <Badge variant="destructive">{tl("Échec", "Failed")}</Badge>;
	if (asset.problems.length) return <Badge variant="outline">{tl("À compléter", "To Complete")}</Badge>;
	return <Badge variant="secondary">{tl("Prêt", "Ready")}</Badge>;
}

function EditDialog({
	asset,
	brandId,
	open,
	onOpenChange,
	onChanged,
}: {
	asset: KitAsset;
	brandId: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onChanged: () => Promise<void>;
}) {
	const initial = editableText(asset);
	const [value, setValue] = useState(initial.value);
	const [problems, setProblems] = useState<string[]>([]);
	const [saving, setSaving] = useState(false);
	useEffect(() => {
		if (open) {
			setValue(editableText(asset).value);
			setProblems([]);
		}
	}, [open, asset]);
	const save = async () => {
		setSaving(true);
		try {
			const payload = editedPayload(asset, initial.field, value);
			const result = await editKitAssetFn({ data: { brandId, id: asset.id, payload } });
			if (!result.ok) {
				setProblems(result.problems);
				return;
			}
			await onChanged();
			onOpenChange(false);
		} catch (error) {
			setProblems([error instanceof Error ? error.message : String(error)]);
		} finally {
			setSaving(false);
		}
	};
	const fieldId = `kit-edit-${asset.id}`;
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>{asset.title}</DialogTitle>
					<DialogDescription>
						{asset.status === "applied"
							? tl(
									"Cet actif est déjà sur le site : il y reste tel quel jusqu’à ce que vous appliquiez la nouvelle version.",
									"This asset is already on the site: it stays as it is until you apply the new version.",
								)
							: tl(
									"Remplacez les passages « à compléter » par des informations vraies. Une fois enregistré, l’actif n’est plus régénéré.",
									"Replace the “to complete” passages with true information. Once saved, the asset is no longer regenerated.",
								)}
					</DialogDescription>
				</DialogHeader>
				<label htmlFor={fieldId} className="sr-only">
					{tl("Contenu de l’actif", "Asset content")}
				</label>
				<Textarea
					id={fieldId}
					value={value}
					onChange={(event) => setValue(event.target.value)}
					rows={EDITOR_ROWS}
					className="font-mono text-sm"
				/>
				{problems.length > 0 && (
					<ul className="space-y-1 text-sm text-destructive" role="alert">
						{problems.map((problem) => (
							<li key={problem}>{problem}</li>
						))}
					</ul>
				)}
				<DialogFooter>
					<Button variant="outline" onClick={() => onOpenChange(false)}>
						{tl("Annuler", "Cancel")}
					</Button>
					<Button onClick={save} disabled={saving}>
						{tl("Enregistrer", "Save")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function useAssetAction(onChanged: () => Promise<void>) {
	const [busy, setBusy] = useState<string | null>(null);
	const [notice, setNotice] = useState<Notice>(null);
	const run = async (name: string, work: () => Promise<{ ok: boolean; message?: string }>, done: string) => {
		setBusy(name);
		setNotice(null);
		try {
			const result = await work();
			setNotice(result.ok ? { ok: true, text: done } : { ok: false, text: result.message ?? "" });
			if (result.ok) await onChanged();
		} catch (error) {
			setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
		} finally {
			setBusy(null);
		}
	};
	return { busy, notice, run };
}

/** Whether the viewer may apply assets to the site (organization admins only). */
export const KitCanManage = createContext(false);

export function AssetRow({
	asset,
	brandId,
	onChanged,
}: {
	asset: KitAsset;
	brandId: string;
	onChanged: () => Promise<void>;
}) {
	const canManage = useContext(KitCanManage);
	const [editing, setEditing] = useState(false);
	const [copied, setCopied] = useState(false);
	const { busy, notice, run } = useAssetAction(onChanged);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), COPIED_MS);
		return () => clearTimeout(timer);
	}, [copied]);
	const data = { brandId, id: asset.id };
	const canChange = canManage || !asset.applicable;
	return (
		<li className="space-y-2 rounded-md border bg-background p-3">
			<div className="flex flex-wrap items-start justify-between gap-2">
				<div className="min-w-0 space-y-1">
					<p className="font-medium break-words">{asset.title}</p>
					<p className="text-xs text-muted-foreground">
						{kindLabel(asset.kind)}
						{asset.target ? ` · ${asset.target}` : ""}
					</p>
				</div>
				<StatusBadge asset={asset} />
			</div>
			{asset.notes && <p className="text-sm whitespace-pre-line text-muted-foreground">{asset.notes}</p>}
			{asset.error && <p className="text-sm text-destructive">{asset.error}</p>}
			<div className="flex flex-wrap gap-2">
				{(asset.canApply || asset.status === "applied") && (
					<ApplyAssetButton
						brandId={brandId}
						assetId={asset.id}
						kind={asset.kind}
						title={asset.title}
						status={asset.status as KitAssetStatus}
						modified={asset.modifiedSinceApplied && asset.canApply}
						canManage={canManage}
						onChanged={onChanged}
					/>
				)}
				<Button
					size="sm"
					variant="outline"
					onClick={async () => {
						await navigator.clipboard.writeText(assetText(asset));
						setCopied(true);
					}}
				>
					{copied ? <IconCheck aria-hidden /> : <IconCopy aria-hidden />}
					{copied ? tl("Copié", "Copied") : tl("Copier", "Copy")}
				</Button>
				<Button size="sm" variant="outline" onClick={() => download(asset)}>
					<IconDownload aria-hidden />
					{tl("Télécharger", "Download")}
				</Button>
				{canChange && (
					<Button size="sm" variant="outline" onClick={() => setEditing(true)}>
						<IconPencil aria-hidden />
						{tl("Modifier", "Edit")}
					</Button>
				)}
				{asset.canDraft && canChange && (
					<Button
						size="sm"
						variant="outline"
						disabled={busy !== null}
						onClick={() =>
							run(
								"draft",
								() => draftKitPageFn({ data }),
								tl("Page rédigée : relisez-la avant de la publier.", "Page written: proofread it before publishing."),
							)
						}
					>
						<IconSparkles aria-hidden />
						{busy === "draft" ? tl("Rédaction…", "Writing…") : tl("Rédiger la page complète", "Write the Full Page")}
					</Button>
				)}
				{asset.status !== "applied" && canChange && (
					<Button
						size="sm"
						variant="ghost"
						disabled={busy !== null}
						onClick={() => run("dismiss", () => dismissKitAssetFn({ data }), tl("Actif écarté.", "Asset dismissed."))}
					>
						<IconX aria-hidden />
						{tl("Écarter", "Dismiss")}
					</Button>
				)}
			</div>
			<NoticeLine notice={notice} />
			<EditDialog asset={asset} brandId={brandId} open={editing} onOpenChange={setEditing} onChanged={onChanged} />
		</li>
	);
}
