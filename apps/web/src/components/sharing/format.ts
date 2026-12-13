import { getLocale, tl } from "@workspace/i18n";

export function formatDateTime(iso: string | null): string {
	if (!iso) return "—";
	return new Intl.DateTimeFormat(getLocale() === "en" ? "en-US" : "fr-FR", {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(iso));
}

export function formatDay(iso: string | null): string {
	if (!iso) return tl("Jamais", "Never");
	return new Intl.DateTimeFormat(getLocale() === "en" ? "en-US" : "fr-FR", { dateStyle: "medium" }).format(
		new Date(iso),
	);
}

export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : tl("Une erreur est survenue.", "Something went wrong.");
}
