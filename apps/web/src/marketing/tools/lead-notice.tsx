import { IconLock } from "@tabler/icons-react";
import { legalPageUrl } from "@workspace/config/legal";
import { getLocale, tl } from "@workspace/i18n";

/** What a free tool does with the e-mail it asks for: nothing is sent automatically. */
export function LeadNotice() {
	return (
		<p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
			<IconLock className="size-3.5 shrink-0" aria-hidden />
			<span>
				{tl(
					"Votre e-mail nous permet de vous recontacter au sujet de ce résultat.",
					"Your e-mail lets us get back to you about this result.",
				)}{" "}
				<a href={legalPageUrl("privacy", getLocale())} className="underline underline-offset-2 hover:text-foreground">
					{tl("Confidentialité", "Privacy")}
				</a>
			</span>
		</p>
	);
}
