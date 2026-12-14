import { tl } from "@workspace/i18n";

export interface FormError {
	message: string;
	/** The form field the error is about, when the server named one. */
	field?: string;
}

const FIELD_MESSAGES: Record<string, () => string> = {
	email: () =>
		tl(
			"Saisissez une adresse e-mail valide, par exemple vous@entreprise.com.",
			"Enter a valid email address, for example you@company.com.",
		),
	contactEmail: () =>
		tl(
			"Saisissez une adresse e-mail valide, par exemple vous@entreprise.com.",
			"Enter a valid email address, for example you@company.com.",
		),
	url: () =>
		tl(
			"Saisissez l’adresse de votre site, par exemple exemple.com.",
			"Enter your website’s address, for example example.com.",
		),
	website: () =>
		tl(
			"Saisissez l’adresse de votre site, par exemple exemple.com.",
			"Enter your website’s address, for example example.com.",
		),
	brandName: () =>
		tl("Indiquez le nom de votre marque (2 caractères au moins).", "Enter your brand name (at least 2 characters)."),
	need: () =>
		tl(
			"Décrivez ce que cherchent vos clients (3 caractères au moins).",
			"Describe what your customers look for (at least 3 characters).",
		),
	contactName: () => tl("Indiquez votre nom (2 caractères au moins).", "Enter your name (at least 2 characters)."),
	company: () =>
		tl(
			"Indiquez le nom de votre entreprise (2 caractères au moins).",
			"Enter your company name (at least 2 characters).",
		),
};

function firstInvalidField(message: string): string | undefined {
	try {
		const issues: unknown = JSON.parse(message);
		if (!Array.isArray(issues)) return undefined;
		const path = (issues[0] as { path?: unknown } | undefined)?.path;
		return Array.isArray(path) && typeof path[0] === "string" ? path[0] : undefined;
	} catch {
		return undefined;
	}
}

/**
 * A server function's input validation fails with the raw list of schema issues
 * as its message; visitors get one sentence in their language instead, naming
 * the field to fix. Messages the server already wrote for people pass through.
 */
export function formError(cause: unknown, fallback: string): FormError {
	const message = cause instanceof Error ? cause.message : "";
	if (!message) return { message: fallback };
	const field = firstInvalidField(message);
	if (field === undefined) return message.trimStart().startsWith("[") ? { message: fallback } : { message };
	return { message: FIELD_MESSAGES[field]?.() ?? fallback, field };
}

/** A field as the visitor last sent it, to fill the form again after the server answered. */
export function fieldValue(values: Record<string, string | string[]> | undefined, name: string): string {
	const value = values?.[name];
	return typeof value === "string" ? value : "";
}
