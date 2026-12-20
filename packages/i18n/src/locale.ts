export const LOCALES = ["fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];

/** Used when neither a saved choice nor the browser's languages say otherwise. */
export const DEFAULT_LOCALE: Locale = "fr";
export const LOCALE_COOKIE = "mentazia_locale";

export const LOCALE_LABELS: Record<Locale, string> = { fr: "Français", en: "English" };

export function isLocale(value: unknown): value is Locale {
	return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** The saved choice wins; otherwise the first supported language the browser lists. */
export function resolveLocale(input: { cookie?: string | null; acceptLanguage?: string | null }): Locale {
	const saved = readLocaleCookie(input.cookie);
	if (saved) return saved;
	for (const part of (input.acceptLanguage ?? "").split(",")) {
		const base = part.split(";")[0]?.trim().toLowerCase().split("-")[0];
		if (isLocale(base)) return base;
	}
	return DEFAULT_LOCALE;
}

export function readLocaleCookie(cookieHeader: string | null | undefined): Locale | undefined {
	for (const pair of (cookieHeader ?? "").split(";")) {
		const [name, value] = pair.trim().split("=");
		if (name === LOCALE_COOKIE && isLocale(value)) return value;
	}
	return undefined;
}

type Resolver = () => Locale | undefined;
const RESOLVER_KEY = Symbol.for("mentazia.i18n.serverLocale");

/** The server registers how to find the current request's locale; the browser never does. */
export function setServerLocaleResolver(resolver: Resolver) {
	(globalThis as Record<symbol, unknown>)[RESOLVER_KEY] = resolver;
}

let browserLocale: Locale | undefined;

export function getLocale(): Locale {
	const resolver = (globalThis as Record<symbol, unknown>)[RESOLVER_KEY] as Resolver | undefined;
	const fromRequest = resolver?.();
	if (fromRequest) return fromRequest;
	if (typeof document !== "undefined") {
		// The server renders <html lang>, so reading it keeps hydration in step with the server.
		browserLocale ??= isLocale(document.documentElement.lang) ? document.documentElement.lang : DEFAULT_LOCALE;
		return browserLocale;
	}
	return DEFAULT_LOCALE;
}

/** The Intl locale for dates and numbers, so a French reader never gets a US-ordered 03/04. */
export function intlLocale(locale: Locale = getLocale()): string {
	return locale === "en" ? "en-GB" : "fr-FR";
}

/** Saves the choice for a year; callers reload so every string re-renders in the new language. */
export function saveLocaleChoice(locale: Locale) {
	// biome-ignore lint/suspicious/noDocumentCookie: a plain cookie is what the server reads on the next request.
	document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
}
