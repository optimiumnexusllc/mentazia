import { IconCheck, IconCopy, IconLinkOff, IconPlus } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { AccessLinkKind, AccessLinkSummary } from "@workspace/lib/agency";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { type ReactNode, useId, useState } from "react";
import { ChoiceGroup } from "@/components/choice-group";
import { errorMessage, formatDateTime, formatDay } from "@/components/sharing/format";
import { createShareLinkFn, revokeShareLinkFn } from "@/server/sharing-fn";

const COPIED_MS = 1_500;
const MONTH_DAYS = 30;
const QUARTER_DAYS = 90;
const YEAR_DAYS = 365;
const NEVER = 0;
const EXPIRY_OPTIONS = [NEVER, MONTH_DAYS, QUARTER_DAYS, YEAR_DAYS] as const;
type Expiry = (typeof EXPIRY_OPTIONS)[number];

function expiryLabel(days: Expiry): string {
	if (days === NEVER) return tl("Jamais", "Never");
	if (days === YEAR_DAYS) return tl("1 an", "1 year");
	return tl(`${days} jours`, `${days} days`);
}

function CopyUrl({ url, label }: { url: string; label: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="flex items-center gap-2">
			<Input readOnly value={url} aria-label={label} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
			<Button
				type="button"
				variant="outline"
				size="sm"
				onClick={async () => {
					await navigator.clipboard.writeText(url);
					setCopied(true);
					setTimeout(() => setCopied(false), COPIED_MS);
				}}
			>
				{copied ? <IconCheck className="size-4" /> : <IconCopy className="size-4" />}
				{copied ? tl("Copié", "Copied") : tl("Copier", "Copy")}
			</Button>
		</div>
	);
}

function statusOf(link: AccessLinkSummary): { label: string; variant: "secondary" | "outline" | "destructive" } {
	if (link.revokedAt) return { label: tl("Révoqué", "Revoked"), variant: "outline" };
	if (!link.active) return { label: tl("Expiré", "Expired"), variant: "outline" };
	return { label: tl("Actif", "Active"), variant: "secondary" };
}

function LinksTable({
	links,
	onRevoke,
	busyId,
	canManage,
}: {
	links: AccessLinkSummary[];
	onRevoke: (link: AccessLinkSummary) => void;
	busyId: string | null;
	canManage: boolean;
}) {
	if (links.length === 0) {
		return <p className="text-sm text-muted-foreground">{tl("Aucun lien pour l’instant.", "No links yet.")}</p>;
	}
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>{tl("Libellé", "Label")}</TableHead>
					<TableHead>{tl("Créé le", "Created")}</TableHead>
					<TableHead>{tl("Expire", "Expires")}</TableHead>
					<TableHead className="text-right">{tl("Ouvertures", "Opens")}</TableHead>
					<TableHead>{tl("Dernière ouverture", "Last Opened")}</TableHead>
					<TableHead>{tl("État", "Status")}</TableHead>
					<TableHead>
						<span className="sr-only">{tl("Actions", "Actions")}</span>
					</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{links.map((link) => {
					const status = statusOf(link);
					return (
						<TableRow key={link.id}>
							<TableCell>
								<span className="font-medium">{link.label || tl("Sans libellé", "Untitled")}</span>
								<span className="block font-mono text-xs text-muted-foreground">{link.tokenHint}</span>
								{link.forReports && (
									<span className="block text-xs text-muted-foreground">
										{tl("Utilisé par l’envoi automatique", "Used by scheduled reports")}
									</span>
								)}
							</TableCell>
							<TableCell>{formatDay(link.createdAt)}</TableCell>
							<TableCell>{formatDay(link.expiresAt)}</TableCell>
							<TableCell className="text-right">{link.viewCount}</TableCell>
							<TableCell>{formatDateTime(link.lastViewedAt)}</TableCell>
							<TableCell>
								<Badge variant={status.variant}>{status.label}</Badge>
							</TableCell>
							<TableCell className="text-right">
								{link.active && canManage && (
									<Button
										type="button"
										variant="ghost"
										size="sm"
										disabled={busyId === link.id}
										onClick={() => onRevoke(link)}
										aria-label={tl(`Révoquer le lien ${link.label}`, `Revoke link ${link.label}`)}
									>
										<IconLinkOff className="size-4" />
										{tl("Révoquer", "Revoke")}
									</Button>
								)}
							</TableCell>
						</TableRow>
					);
				})}
			</TableBody>
		</Table>
	);
}

/** Links and schedules reach people outside the organization, so only admins make or change them. */
export function AdminOnlyNotice() {
	return (
		<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
			{tl(
				"Seul un administrateur de l’organisation peut créer, révoquer ou programmer des envois.",
				"Only an organization admin can create, revoke or schedule sends.",
			)}
		</p>
	);
}

export function ShareLinksCard({
	brandId,
	kind,
	links,
	title,
	description,
	onChanged,
	canManage,
	children,
}: {
	brandId: string;
	kind: AccessLinkKind;
	links: AccessLinkSummary[];
	title: string;
	description: string;
	onChanged: () => void;
	canManage: boolean;
	children?: ReactNode;
}) {
	const labelId = useId();
	const [label, setLabel] = useState("");
	const [expiry, setExpiry] = useState<Expiry>(NEVER);
	const [created, setCreated] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function create() {
		setBusy("create");
		setError(null);
		try {
			const { url } = await createShareLinkFn({
				data: { brandId, kind, label, expiresInDays: expiry === NEVER ? null : expiry },
			});
			setCreated(url);
			setLabel("");
			onChanged();
		} catch (cause) {
			setError(errorMessage(cause));
		} finally {
			setBusy(null);
		}
	}

	async function revoke(link: AccessLinkSummary) {
		const confirmed = window.confirm(
			tl(
				"Révoquer ce lien ? Les personnes qui l’ont ne pourront plus l’ouvrir. C’est définitif.",
				"Revoke this link? Anyone who has it will no longer be able to open it. This can’t be undone.",
			),
		);
		if (!confirmed) return;
		setBusy(link.id);
		setError(null);
		try {
			await revokeShareLinkFn({ data: { brandId, linkId: link.id } });
			onChanged();
		} catch (cause) {
			setError(errorMessage(cause));
		} finally {
			setBusy(null);
		}
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>{title}</CardTitle>
				<CardDescription>{description}</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				{!canManage && <AdminOnlyNotice />}
				{canManage && (
					<div className="flex flex-wrap items-end gap-4">
						<div className="min-w-56 flex-1 space-y-1.5">
							<Label htmlFor={labelId}>{tl("Libellé (pour vous retrouver)", "Label (for your reference)")}</Label>
							<Input
								id={labelId}
								value={label}
								maxLength={80}
								placeholder={tl("Ex. : Direction marketing du client", "E.g. Client marketing team")}
								onChange={(e) => setLabel(e.target.value)}
							/>
						</div>
						<div className="space-y-1.5">
							<p className="text-sm font-medium">{tl("Expiration", "Expiry")}</p>
							<ChoiceGroup
								label={tl("Expiration", "Expiry")}
								value={expiry}
								onChange={setExpiry}
								options={EXPIRY_OPTIONS.map((value) => ({ value, label: expiryLabel(value) }))}
							/>
						</div>
						<Button type="button" onClick={create} disabled={busy !== null}>
							<IconPlus className="size-4" />
							{tl("Créer un lien", "Create Link")}
						</Button>
					</div>
				)}
				{created && (
					<div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-4" role="status">
						<p className="text-sm font-medium">
							{tl(
								"Lien créé. Copiez-le maintenant : pour votre sécurité, il ne sera plus affiché en entier.",
								"Link created. Copy it now: for your security, it won’t be shown in full again.",
							)}
						</p>
						<CopyUrl url={created} label={tl("Nouveau lien", "New link")} />
					</div>
				)}
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
				{children}
				<LinksTable
					links={links.filter((link) => link.kind === kind)}
					onRevoke={revoke}
					busyId={busy}
					canManage={canManage}
				/>
			</CardContent>
		</Card>
	);
}
