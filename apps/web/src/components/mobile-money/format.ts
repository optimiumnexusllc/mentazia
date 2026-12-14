import { getLocale } from "@workspace/i18n";

/** In UTC, like the periods and the e-mails, so the page and the receipt never disagree on the day. */
export function formatDay(iso: string | Date): string {
	return new Date(iso).toLocaleDateString(getLocale() === "en" ? "en-GB" : "fr-FR", {
		day: "numeric",
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	});
}
