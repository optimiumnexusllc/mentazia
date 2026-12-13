import { getLocale, tl } from "@workspace/i18n";

const PERCENT = 100;

export function percent(value: number | null): string {
	if (value === null) return "—";
	const rounded = Math.round(value * PERCENT);
	return getLocale() === "fr" ? `${rounded} %` : `${rounded}%`;
}

/** Signed points with words, so the direction never rests on color alone. */
export function deltaPoints(delta: number | null): string {
	if (delta === null) return tl("pas de semaine précédente", "no previous week");
	if (delta === 0) return tl("stable", "steady");
	const value = Math.abs(delta).toLocaleString(getLocale() === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: 1 });
	return delta > 0 ? tl(`+${value} pt`, `+${value} pt`) : tl(`−${value} pt`, `−${value} pt`);
}

export function shortDate(iso: string | null): string {
	if (!iso) return "—";
	return new Intl.DateTimeFormat(getLocale() === "en" ? "en-US" : "fr-FR", {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	}).format(new Date(iso));
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** "il y a 3 h", "il y a 2 j": enough to spot a brand that went quiet. */
export function ago(iso: string | null, now = Date.now()): string {
	if (!iso) return tl("jamais", "never");
	const elapsed = Math.max(0, now - Date.parse(iso));
	const rtf = new Intl.RelativeTimeFormat(getLocale() === "en" ? "en" : "fr", { numeric: "auto" });
	if (elapsed < DAY_MS) return rtf.format(-Math.round(elapsed / HOUR_MS), "hour");
	return rtf.format(-Math.round(elapsed / DAY_MS), "day");
}
