import { getLocale } from "@workspace/i18n";

export function formatDay(iso: string | Date): string {
	return new Date(iso).toLocaleDateString(getLocale() === "en" ? "en-GB" : "fr-FR", {
		day: "numeric",
		month: "long",
		year: "numeric",
	});
}
