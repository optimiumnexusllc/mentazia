import { getLocale, LOCALE_LABELS, LOCALES, type Locale, saveLocaleChoice } from "@workspace/i18n";
import { cn } from "@workspace/ui/lib/utils";
import { saveLocalePreferenceFn } from "@/server/notifications-fn";

/** Saves the choice and reloads, so server-rendered text, titles and emails all follow it. */
export async function switchLocale(locale: Locale) {
	if (locale === getLocale()) return;
	saveLocaleChoice(locale);
	// Remembered on the account too, so e-mails sent later by the worker use it. Best effort: the
	// cookie alone already switches the interface.
	await saveLocalePreferenceFn({ data: { locale } }).catch(() => undefined);
	window.location.reload();
}

/** Compact FR | EN toggle for pages outside the app shell. */
export function LanguageSwitcher({ className }: { className?: string }) {
	const current = getLocale();
	return (
		<span className={cn("inline-flex items-center gap-1 text-xs text-muted-foreground", className)}>
			{LOCALES.map((locale, index) => (
				<span key={locale} className="inline-flex items-center gap-1">
					{index > 0 && <span aria-hidden>·</span>}
					<button
						type="button"
						lang={locale}
						onClick={() => switchLocale(locale)}
						aria-pressed={locale === current}
						title={LOCALE_LABELS[locale]}
						className={cn(
							"cursor-pointer rounded px-1 uppercase hover:text-foreground",
							locale === current && "font-semibold text-foreground",
						)}
					>
						{locale}
					</button>
				</span>
			))}
		</span>
	);
}
