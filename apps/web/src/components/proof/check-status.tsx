import { IconAlertTriangle, IconCircleCheck, IconCircleDashed, IconCircleX } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { CheckStatus } from "@workspace/lib/proof";
import { cn } from "@workspace/ui/lib/utils";

const STYLE: Record<CheckStatus, { icon: typeof IconCircleCheck; tone: string }> = {
	ok: { icon: IconCircleCheck, tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
	warn: { icon: IconAlertTriangle, tone: "bg-amber-50 text-amber-900 ring-amber-200" },
	ko: { icon: IconCircleX, tone: "bg-red-50 text-red-800 ring-red-200" },
	"not-configured": { icon: IconCircleDashed, tone: "bg-slate-50 text-slate-600 ring-slate-200" },
};

export function statusLabel(status: CheckStatus): string {
	switch (status) {
		case "ok":
			return tl("OK", "OK");
		case "warn":
			return tl("À surveiller", "Needs Attention");
		case "ko":
			return tl("En échec", "Failing");
		default:
			return tl("Non configuré", "Not Configured");
	}
}

/** A status as icon and word, so it never rests on color alone. */
export function CheckStatusBadge({ status, compact = false }: { status: CheckStatus; compact?: boolean }) {
	const { icon: Icon, tone } = STYLE[status];
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
				tone,
			)}
			title={compact ? statusLabel(status) : undefined}
		>
			<Icon className="size-3.5" aria-hidden />
			{compact ? <span className="sr-only">{statusLabel(status)}</span> : statusLabel(status)}
		</span>
	);
}
