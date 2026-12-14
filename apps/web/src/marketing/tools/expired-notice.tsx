import { tl } from "@workspace/i18n";
import { cn } from "@workspace/ui/lib/utils";

/** Said when a tool's page is opened with a result that is no longer kept (or never was). */
export function ExpiredNotice({ quote = false, className }: { quote?: boolean; className?: string }) {
	return (
		<p role="status" className={cn("text-sm text-muted-foreground", className)}>
			{quote
				? tl(
						"Cette confirmation a expiré : elle n’est gardée que 30 minutes. Une demande déjà envoyée reste bien enregistrée.",
						"This confirmation has expired: it is only kept for 30 minutes. A request you already sent is still recorded.",
					)
				: tl(
						"Ce résultat a expiré : il n’est gardé que 30 minutes. Relancez le formulaire pour en obtenir un nouveau.",
						"This result has expired: it is only kept for 30 minutes. Send the form again to get a new one.",
					)}
		</p>
	);
}
