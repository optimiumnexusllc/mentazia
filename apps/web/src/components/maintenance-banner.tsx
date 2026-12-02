/**
 * Signed-in users see a scheduled maintenance coming (7 days ahead);
 * administrators are reminded while maintenance is on, since they are the only
 * ones who can still reach the app.
 */

import { IconBarrierBlock, IconCalendarEvent } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { formatEnd } from "@workspace/lib/maintenance/page";
import { getMaintenanceNoticeFn } from "@/server/maintenance-fn";

export function MaintenanceBanner() {
	const { data: notice } = useQuery({
		queryKey: ["maintenance-notice"],
		queryFn: () => getMaintenanceNoticeFn(),
		staleTime: 60_000,
		refetchInterval: 120_000,
	});
	if (!notice) return null;
	const locale = getLocale() === "en" ? "en" : "fr";
	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const at = (iso: string) => formatEnd(new Date(iso), locale, timeZone);

	if (notice.kind === "active") {
		return (
			<div
				role="status"
				className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950"
			>
				<IconBarrierBlock className="size-4 shrink-0" aria-hidden />
				<span className="font-medium">
					{tl(
						"Maintenance active : vos clients voient la page de maintenance, vous seul accédez à la plateforme.",
						"Maintenance is on: your customers see the maintenance page, only administrators can reach the platform.",
					)}
				</span>
				<Link to="/admin/maintenance" className="underline underline-offset-4">
					{tl("Gérer", "Manage")}
				</Link>
			</div>
		);
	}

	return (
		<div
			role="status"
			className="flex items-start gap-3 border-b border-indigo-200 bg-indigo-50 px-4 py-2 text-sm text-indigo-950"
		>
			<IconCalendarEvent className="mt-0.5 size-4 shrink-0" aria-hidden />
			<span>
				<strong className="font-medium">
					{notice.endsAt
						? tl(
								`Maintenance prévue du ${at(notice.startsAt)} au ${at(notice.endsAt)}.`,
								`Maintenance planned from ${at(notice.startsAt)} to ${at(notice.endsAt)}.`,
							)
						: tl(`Maintenance prévue le ${at(notice.startsAt)}.`, `Maintenance planned on ${at(notice.startsAt)}.`)}
				</strong>{" "}
				{notice.message}
			</span>
		</div>
	);
}
