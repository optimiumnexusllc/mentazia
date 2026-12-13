/**
 * "Appliquer" for one kit asset: preview of what changes (before and after),
 * the channel, draft or publish for content, then the result checked on the
 * public page. Once applied: check again or undo. The kit pages mount this
 * next to each asset; everything that changes the site is for org admins.
 */

import { IconArrowBackUp, IconCircleCheck, IconRefresh, IconWand } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import type { ApplyPreview, Verification } from "@workspace/lib/apply";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Checkbox } from "@workspace/ui/components/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@workspace/ui/components/dialog";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useEffect, useId, useState } from "react";
import { ChoiceGroup } from "@/components/choice-group";
import { type ApplyOutcomeView, applyAssetFn, previewAssetFn, revertAssetFn, verifyAssetFn } from "@/server/apply-fn";
import { type Mode, effectiveMode as modeSent, withChannel } from "./apply-mode";
import { ChangeDiff } from "./change-diff";
import {
	type ApplyChannelName,
	channelLabel,
	type KitStatus,
	kindLabel,
	statusLabel,
	verificationLabel,
} from "./labels";
import { ManualGuide } from "./manual-guide";

export interface ApplyAssetButtonProps {
	readonly brandId: string;
	readonly assetId: string;
	readonly kind: string;
	readonly title: string;
	readonly status: KitStatus;
	/** Applied, then edited: the new version can be applied over the one on the site. */
	readonly modified?: boolean;
	readonly canManage: boolean;
	/** Called after an apply or an undo, to refresh the kit's list. */
	readonly onChanged?: () => void | Promise<void>;
}

const BADGE_VARIANTS: Partial<Record<KitStatus, "destructive" | "default">> = {
	failed: "destructive",
	applied: "default",
};

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function ApplyStatusBadge({ status }: { status: KitStatus }) {
	return <Badge variant={BADGE_VARIANTS[status] ?? "outline"}>{statusLabel(status)}</Badge>;
}

export function VerificationResult({ verification }: { verification: Verification }) {
	const good = verification.status === "ok" || verification.status === "skipped";
	return (
		<div role="status" className="space-y-2 rounded-md border p-3 text-sm">
			<p className={good ? "flex items-center gap-2 font-medium text-emerald-700" : "font-medium text-destructive"}>
				{good && <IconCircleCheck className="size-4" aria-hidden />}
				{verificationLabel(verification.status)}
			</p>
			{verification.url && <p className="break-all text-xs text-muted-foreground">{verification.url}</p>}
			{verification.checks.length > 0 && (
				<ul className="space-y-1">
					{verification.checks.map((check) => (
						<li key={check.label}>
							<span className="font-medium">{check.ok ? tl("Trouvé", "Found") : tl("Absent", "Missing")}</span>
							{" — "}
							{check.label}
						</li>
					))}
				</ul>
			)}
			{verification.note && <p className="text-muted-foreground">{verification.note}</p>}
		</div>
	);
}

function ModeChoice({
	preview,
	mode,
	setMode,
	confirmed,
	setConfirmed,
}: {
	preview: ApplyPreview;
	mode: Mode;
	setMode: (mode: Mode) => void;
	confirmed: boolean;
	setConfirmed: (value: boolean) => void;
}) {
	const confirmId = useId();
	if (!preview.contentChange || preview.channel === "manual") return null;
	if (preview.channel === "github") {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					"Une demande de fusion sera ouverte sur GitHub : rien ne change sur le site avant que vous la fusionniez.",
					"A pull request will be opened on GitHub: nothing changes on the site until you merge it.",
				)}
			</p>
		);
	}
	if (preview.channel === "edge") return <EdgePublishConfirm confirmed={confirmed} setConfirmed={setConfirmed} />;
	return (
		<div className="space-y-2">
			<ChoiceGroup
				value={mode}
				onChange={(next) => {
					setMode(next);
					setConfirmed(false);
				}}
				label={tl("Brouillon ou publication", "Draft or publish")}
				options={[
					{ value: "draft", label: tl("Enregistrer en brouillon", "Save as Draft") },
					{ value: "publish", label: tl("Publier", "Publish") },
				]}
			/>
			{mode === "draft" && (
				<p className="text-sm text-muted-foreground">
					{tl(
						"Seuls les éditeurs connectés au site le verront, jusqu’à ce qu’il soit publié.",
						"Only editors signed in to the site will see it until it is published.",
					)}
				</p>
			)}
			{mode === "publish" && !preview.publishAllowed && preview.channel !== "wordpress" && (
				<p className="text-sm text-destructive">
					{tl(
						"La publication directe n’est pas autorisée pour cette connexion : activez-la dans « Appliqué sur votre site » → Connexions du site, ou enregistrez un brouillon.",
						"Direct publishing is not allowed for this connection: turn it on in “Applied on Your Site” → Site Connections, or save a draft.",
					)}
				</p>
			)}
			{mode === "publish" && !preview.publishAllowed && preview.channel === "wordpress" && (
				<p className="text-sm text-destructive">
					{tl(
						"Le site n’autorise pas la publication directe : cochez « Autoriser Mentazia à publier directement du contenu » dans WordPress (Réglages → Mentazia GEO), ou enregistrez un brouillon.",
						"The site does not allow direct publishing: tick “Allow Mentazia to publish content directly” in WordPress (Settings → Mentazia GEO), or save a draft.",
					)}
				</p>
			)}
			{mode === "publish" && preview.publishAllowed && (
				<div className="flex items-start gap-2">
					<Checkbox id={confirmId} checked={confirmed} onCheckedChange={(value) => setConfirmed(value === true)} />
					<Label htmlFor={confirmId} className="text-sm font-normal leading-snug">
						{tl(
							"Je confirme la publication : ce contenu sera visible de tous les visiteurs du site.",
							"I confirm publishing: this content will be visible to every visitor of the site.",
						)}
					</Label>
				</div>
			)}
		</div>
	);
}

/** Mentazia Edge has no drafts: what it adds is on the page for everyone as soon as it is applied. */
function EdgePublishConfirm({
	confirmed,
	setConfirmed,
}: {
	confirmed: boolean;
	setConfirmed: (value: boolean) => void;
}) {
	const confirmId = useId();
	return (
		<div className="space-y-2">
			<p className="text-sm text-muted-foreground">
				{tl(
					"Avec Mentazia Edge, il n’y a pas de brouillon : ce contenu s’affiche à tous les visiteurs dès l’application, et disparaît à l’annulation.",
					"With Mentazia Edge there is no draft: this content shows to every visitor as soon as it is applied, and goes away on undo.",
				)}
			</p>
			<div className="flex items-start gap-2">
				<Checkbox id={confirmId} checked={confirmed} onCheckedChange={(value) => setConfirmed(value === true)} />
				<Label htmlFor={confirmId} className="text-sm font-normal leading-snug">
					{tl(
						"Je confirme la publication : ce contenu sera visible de tous les visiteurs du site.",
						"I confirm publishing: this content will be visible to every visitor of the site.",
					)}
				</Label>
			</div>
		</div>
	);
}

function outcomeText(result: ApplyOutcomeView): string {
	if (result.outcome === "unchanged")
		return tl("Déjà en place : rien n’a été renvoyé.", "Already in place: nothing was sent again.");
	if (result.channel === "github") return tl("Demande de fusion ouverte.", "Pull request opened.");
	return result.liveStatus === "draft"
		? tl("Enregistré en brouillon.", "Saved as a draft.")
		: tl("Appliqué.", "Applied.");
}

function applyLabel(preview: ApplyPreview | null, mode: Mode): string {
	if (preview?.channel === "manual") return tl("J’ai fait la modification", "I Made the Change");
	return mode === "publish" && preview?.contentChange ? tl("Publier", "Publish") : tl("Appliquer", "Apply");
}

function Outcome({ result }: { result: ApplyOutcomeView }) {
	return (
		<div className="space-y-3">
			<p role="status" className="flex items-center gap-2 text-sm font-medium text-emerald-700">
				<IconCircleCheck className="size-4" aria-hidden />
				{outcomeText(result)}
			</p>
			{result.link && (
				<a
					href={result.link}
					target="_blank"
					rel="noopener noreferrer"
					className="break-all text-sm underline underline-offset-4"
				>
					{result.link}
				</a>
			)}
			{result.note && <p className="text-sm text-muted-foreground">{result.note}</p>}
			{result.verification && <VerificationResult verification={result.verification} />}
			{result.auditScore !== null && (
				<p className="text-sm">
					{tl(
						`Audit technique relancé : score ${result.auditScore}/100.`,
						`Technical audit rerun: score ${result.auditScore}/100.`,
					)}
				</p>
			)}
		</div>
	);
}

function PreviewBody({
	preview,
	loading,
	onChannel,
	mode,
	setMode,
	confirmed,
	setConfirmed,
}: {
	preview: ApplyPreview | null;
	loading: boolean;
	onChannel: (channel: ApplyChannelName) => void;
	mode: Mode;
	setMode: (mode: Mode) => void;
	confirmed: boolean;
	setConfirmed: (value: boolean) => void;
}) {
	if (loading || !preview) return loading ? <Skeleton className="h-40 w-full" /> : null;
	return (
		<div className="space-y-5">
			{preview.channels.length > 1 && (
				<ChoiceGroup
					value={preview.channel}
					onChange={onChannel}
					label={tl("Comment l’appliquer", "How to apply it")}
					options={preview.channels.map((value) => ({ value, label: channelLabel(value) }))}
				/>
			)}
			{preview.alreadyApplied && (
				<p className="text-sm text-muted-foreground">
					{tl("Cette version est déjà appliquée.", "This version is already applied.")}
				</p>
			)}
			{preview.channel === "manual" ? (
				<ManualGuide guide={preview.guide} />
			) : (
				<section aria-label={tl("Ce qui va changer", "What will change")} className="space-y-2">
					<h3 className="text-sm font-semibold">{tl("Ce qui va changer", "What Will Change")}</h3>
					<ChangeDiff changes={preview.changes} />
				</section>
			)}
			<ModeChoice preview={preview} mode={mode} setMode={setMode} confirmed={confirmed} setConfirmed={setConfirmed} />
		</div>
	);
}

function ApplyDialog({ props, onClose }: { props: ApplyAssetButtonProps; onClose: () => void }) {
	const [channel, setChannel] = useState<ApplyChannelName | undefined>(undefined);
	const [mode, setMode] = useState<Mode>("draft");
	const [confirmed, setConfirmed] = useState(false);
	const chooseChannel = (next: ApplyChannelName) => {
		const reset = withChannel(next);
		setChannel(reset.channel);
		setMode(reset.mode);
		setConfirmed(reset.confirmed);
	};
	const [preview, setPreview] = useState<ApplyPreview | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [result, setResult] = useState<ApplyOutcomeView | null>(null);

	useEffect(() => {
		let live = true;
		setPreview(null);
		setError(null);
		const load = async () => {
			try {
				const next = await previewAssetFn({ data: { brandId: props.brandId, assetId: props.assetId, mode, channel } });
				if (live) setPreview(next);
			} catch (failure) {
				if (live) setError(errorText(failure));
			}
		};
		void load();
		return () => {
			live = false;
		};
	}, [props.brandId, props.assetId, mode, channel]);

	const effectiveMode = modeSent(preview, mode);
	const blocked =
		!preview ||
		busy ||
		(preview.contentChange &&
			preview.channel !== "manual" &&
			effectiveMode === "publish" &&
			(!preview.publishAllowed || !confirmed));

	const run = async () => {
		if (!preview) return;
		setBusy(true);
		setError(null);
		try {
			setResult(
				await applyAssetFn({
					data: {
						brandId: props.brandId,
						assetId: props.assetId,
						mode: effectiveMode,
						channel: preview.channel,
						confirmPublish: confirmed,
					},
				}),
			);
			await props.onChanged?.();
		} catch (failure) {
			setError(errorText(failure));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>{props.title}</DialogTitle>
					<DialogDescription>
						{kindLabel(props.kind)}
						{preview ? ` — ${channelLabel(preview.channel)}` : ""}
					</DialogDescription>
				</DialogHeader>
				{result ? (
					<Outcome result={result} />
				) : (
					<PreviewBody
						preview={preview}
						loading={!preview && !error}
						onChannel={chooseChannel}
						mode={mode}
						setMode={setMode}
						confirmed={confirmed}
						setConfirmed={setConfirmed}
					/>
				)}
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
				{error && !preview && !result && channel !== "manual" && (
					<Button variant="outline" className="self-start" onClick={() => chooseChannel("manual")}>
						{tl("Voir le guide pour le faire à la main", "See the Guide to Do It by Hand")}
					</Button>
				)}
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						{result ? tl("Fermer", "Close") : tl("Annuler", "Cancel")}
					</Button>
					{!result && (
						<Button disabled={blocked} onClick={run}>
							{applyLabel(preview, effectiveMode)}
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** Apply, check and undo for one asset. */
export function ApplyAssetButton(props: ApplyAssetButtonProps) {
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [link, setLink] = useState<string | null>(null);
	const [verification, setVerification] = useState<Verification | null>(null);

	const changed = async () => {
		await queryClient.invalidateQueries({ queryKey: ["apply-history", props.brandId] });
		await props.onChanged?.();
	};

	const act = async (work: () => Promise<void>) => {
		setBusy(true);
		setMessage(null);
		setLink(null);
		try {
			await work();
		} catch (failure) {
			setMessage(errorText(failure));
		} finally {
			setBusy(false);
		}
	};

	const undo = () =>
		act(async () => {
			if (!window.confirm(tl("Annuler cette modification sur le site ?", "Undo this change on the site?"))) return;
			const undone = await revertAssetFn({ data: { brandId: props.brandId, assetId: props.assetId } });
			setVerification(null);
			setLink(undone.pending ? undone.link : null);
			setMessage(
				undone.pending
					? (undone.note ??
							tl(
								"Annulation en attente : la modification reste sur le site pour l’instant.",
								"Undo pending: the change stays on the site for now.",
							))
					: tl(
							"Modification annulée : ce qui était là avant est rétabli.",
							"Change undone: what was there before is back.",
						),
			);
			await changed();
		});

	const check = () =>
		act(async () => {
			const checked = await verifyAssetFn({ data: { brandId: props.brandId, assetId: props.assetId } });
			setVerification(checked.verification);
			await changed();
		});

	const applied = props.status === "applied";
	return (
		<div className="space-y-2">
			<div className="flex flex-wrap items-center gap-2">
				<ApplyStatusBadge status={props.status} />
				{applied ? (
					<>
						<Button size="sm" variant="outline" disabled={busy} onClick={check}>
							<IconRefresh aria-hidden />
							{tl("Vérifier sur le site", "Check on the Site")}
						</Button>
						{props.canManage && props.modified && (
							<Button size="sm" disabled={busy} onClick={() => setOpen(true)}>
								<IconWand aria-hidden />
								{tl("Appliquer la nouvelle version", "Apply the New Version")}
							</Button>
						)}
						{props.canManage && (
							<Button size="sm" variant="outline" disabled={busy} onClick={undo}>
								<IconArrowBackUp aria-hidden />
								{tl("Annuler la modification", "Undo the Change")}
							</Button>
						)}
					</>
				) : (
					<Button
						size="sm"
						disabled={!props.canManage || props.status === "dismissed"}
						title={props.canManage ? undefined : tl("Réservé aux administrateurs", "Admins only")}
						onClick={() => setOpen(true)}
					>
						<IconWand aria-hidden />
						{props.status === "reverted" || props.status === "failed"
							? tl("Appliquer à nouveau", "Apply Again")
							: tl("Appliquer", "Apply")}
					</Button>
				)}
			</div>
			{message && (
				<p role="status" className="text-sm">
					{message}
				</p>
			)}
			{link && (
				<a
					href={link}
					target="_blank"
					rel="noopener noreferrer"
					className="break-all text-sm underline underline-offset-4"
				>
					{link}
				</a>
			)}
			{verification && <VerificationResult verification={verification} />}
			{open && (
				<ApplyDialog
					props={{ ...props, onChanged: changed }}
					onClose={() => {
						setOpen(false);
					}}
				/>
			)}
		</div>
	);
}
