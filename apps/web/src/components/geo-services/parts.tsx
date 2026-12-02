/** Small pieces shared by the customer's GEO services space and the team's console. */

import { IconMessageCircle, IconProgressCheck, IconUserCheck } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { cn } from "@workspace/ui/lib/utils";
import { deliverableStatusLabel, formatDate, requestStatusLabel, statusTone } from "@/lib/geo-services-labels";
import type { EventView } from "@/server/geo-services";

export function StatusPill({ status, kind }: { status: string; kind: "request" | "deliverable" }) {
	return (
		<span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", statusTone(status))}>
			{kind === "request" ? requestStatusLabel(status) : deliverableStatusLabel(status)}
		</span>
	);
}

export function ProgressBar({ percent, label }: { percent: number; label: string }) {
	return (
		<div className="space-y-1.5">
			<div className="flex justify-between text-sm">
				<span className="text-muted-foreground">{label}</span>
				<span className="font-medium">{percent} %</span>
			</div>
			<div
				className="h-2 overflow-hidden rounded-full bg-muted"
				role="progressbar"
				aria-valuenow={percent}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-label={label}
			>
				<div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
			</div>
		</div>
	);
}

function eventText(event: EventView, titles: Map<string, string>): string {
	const about = event.deliverableId ? titles.get(event.deliverableId) : undefined;
	if (event.kind === "comment") return event.body;
	if (event.body === "new") return tl("Demande créée", "Request created");
	const status = event.deliverableId ? deliverableStatusLabel(event.body) : requestStatusLabel(event.body);
	return about ? `${status} : ${about}` : status;
}

/** The mission's history, oldest first: comments and every status change. */
export function Timeline({
	events,
	titles,
	empty,
}: {
	events: EventView[];
	titles: Map<string, string>;
	empty?: string;
}) {
	if (events.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{empty ?? tl("Aucun échange pour l’instant.", "No messages yet.")}
			</p>
		);
	}
	return (
		<ol className="space-y-3">
			{events.map((event) => {
				const Icon =
					event.kind === "comment" ? IconMessageCircle : event.side === "client" ? IconUserCheck : IconProgressCheck;
				const who =
					event.side === "team"
						? tl("Équipe Mentazia", "Mentazia team")
						: event.side === "system"
							? "Mentazia"
							: event.authorName || tl("Client", "Customer");
				return (
					<li key={event.id} className="flex gap-3">
						<Icon
							className={cn("mt-0.5 size-4 shrink-0", event.side === "client" ? "text-amber-600" : "text-primary")}
							aria-hidden
						/>
						<div className="min-w-0 flex-1">
							<p className="text-xs text-muted-foreground">
								<span className="font-medium text-foreground">{who}</span> · {formatDate(event.createdAt, true)}
							</p>
							<p
								className={cn(
									"mt-0.5 text-sm whitespace-pre-wrap break-words",
									event.kind === "comment" ? "rounded-md bg-muted/60 px-3 py-2" : "text-muted-foreground",
								)}
							>
								{eventText(event, titles)}
							</p>
						</div>
					</li>
				);
			})}
		</ol>
	);
}
