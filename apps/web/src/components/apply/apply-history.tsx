/** The log of what was applied, undone and checked on the brand's site, newest first. */

import { useQuery } from "@tanstack/react-query";
import { getLocale, tl } from "@workspace/i18n";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { useState } from "react";
import { type ApplyEventView, getApplyHistoryFn } from "@/server/apply-fn";
import { ChangeDiff } from "./change-diff";
import { actionLabel, channelLabel, formatWhen, kindLabel, outcomeLabel, verificationLabel } from "./labels";

const DEFAULT_LIMIT = 100;

function detailOf(event: ApplyEventView): string | null {
	if (event.detail === "undone-on-site") return tl("Annulé depuis WordPress", "Undone from WordPress");
	if (event.verification) return verificationLabel(event.verification.status);
	return event.outcome === "failed" ? event.detail : null;
}

function EventRow({ event }: { event: ApplyEventView }) {
	const [open, setOpen] = useState(false);
	const detail = detailOf(event);
	const expandable = event.changes.length > 0;
	return (
		<>
			<TableRow>
				<TableCell className="whitespace-nowrap text-sm">{formatWhen(event.createdAt)}</TableCell>
				<TableCell>
					<p className="text-sm font-medium">{event.assetTitle}</p>
					<p className="text-xs text-muted-foreground">
						{kindLabel(event.assetKind)}
						{event.target ? ` — ${event.target}` : ""}
					</p>
				</TableCell>
				<TableCell className="text-sm">
					{actionLabel(event.action)}
					{event.mode === "draft" ? tl(" (brouillon)", " (draft)") : ""}
					<p className="text-xs text-muted-foreground">{channelLabel(event.channel)}</p>
				</TableCell>
				<TableCell className="text-sm">
					<span className={event.outcome === "failed" ? "font-medium text-destructive" : undefined}>
						{outcomeLabel(event.outcome)}
					</span>
					{detail && <p className="text-xs text-muted-foreground">{detail}</p>}
				</TableCell>
				<TableCell className="text-right">
					{expandable && (
						<button
							type="button"
							aria-expanded={open}
							onClick={() => setOpen(!open)}
							className="cursor-pointer text-sm underline underline-offset-4"
						>
							{open ? tl("Masquer", "Hide") : tl("Avant / après", "Before / After")}
						</button>
					)}
				</TableCell>
			</TableRow>
			{open && (
				<TableRow>
					<TableCell colSpan={5} className="bg-muted/30">
						<ChangeDiff changes={event.changes} />
					</TableCell>
				</TableRow>
			)}
		</>
	);
}

export function ApplyHistory({
	brandId,
	assetId,
	limit = DEFAULT_LIMIT,
}: {
	brandId: string;
	assetId?: string;
	limit?: number;
}) {
	const { data, isPending, error } = useQuery({
		queryKey: ["apply-history", brandId, assetId ?? "all", limit, getLocale()],
		queryFn: () => getApplyHistoryFn({ data: { brandId, assetId, limit } }),
	});
	if (isPending) return <Skeleton className="h-40 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	if (!data.length) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl(
					"Rien n’a encore été appliqué. Les recommandations du Kit GEO ont un bouton « Appliquer ».",
					"Nothing applied yet. GEO Kit recommendations have an “Apply” button.",
				)}
			</p>
		);
	}
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>{tl("Date", "Date")}</TableHead>
					<TableHead>{tl("Élément", "Item")}</TableHead>
					<TableHead>{tl("Action", "Action")}</TableHead>
					<TableHead>{tl("Résultat", "Result")}</TableHead>
					<TableHead>
						<span className="sr-only">{tl("Détails", "Details")}</span>
					</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{data.map((event) => (
					<EventRow key={event.id} event={event} />
				))}
			</TableBody>
		</Table>
	);
}
