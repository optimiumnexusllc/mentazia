/**
 * The public site's forms (free audit, AI check, services quote) as plain HTML
 * forms that post to their own page: they work with no JavaScript at all. The
 * server runs the request, keeps the outcome for half an hour under a random
 * token, and redirects to the page with that token (post/redirect/get), so a
 * reload never sends the form twice and the result page can be read back.
 */

import { randomBytes } from "node:crypto";
import { tl } from "@workspace/i18n";
import { z } from "zod";
import { TtlCache } from "@/marketing/lru";
import { type FormError, formError } from "@/marketing/tools/form-error";
import { clientAddress } from "./client-address";
import { BodyTooLarge, readCapped } from "./read-capped";

export type ToolKind = "audit" | "ai-check" | "quote";

export type FormValues = Record<string, string | string[]>;

export interface ToolOutcome {
	kind: ToolKind;
	/** What the visitor typed, to show the form again as they left it. */
	values: FormValues;
	result?: unknown;
	error?: FormError;
}

const TOKEN_BYTES = 18;
const MS_PER_MINUTE = 60_000;
const KEPT_MINUTES = 30;
const KEPT_OUTCOMES = 2000;
const VALUE_MAX = 3000;
const LIST_MAX = 12;
const SEE_OTHER = 303;
const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const TOO_LARGE = 413;
const UNSUPPORTED = 415;
/** The longest form (the quote, with its 3,000-character message) is well under this once encoded. */
export const FORM_MAX_BYTES = 64 * 1024;

const OUTCOMES = new TtlCache<ToolOutcome>({ max: KEPT_OUTCOMES, ttlMs: KEPT_MINUTES * MS_PER_MINUTE });
// A token as minted below: matches "Qm9uam91ci1tb25kZS0xMjM0", rejects "../x" and "a b".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%7B16%2C64%7D%24&flags=&testString=Qm9uam91ci1tb25kZS0xMjM0%0A..%2Fx%0Aa%20b
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export function saveOutcome(outcome: ToolOutcome, cache: TtlCache<ToolOutcome> = OUTCOMES): string {
	const token = randomBytes(TOKEN_BYTES).toString("base64url");
	cache.set(token, outcome);
	return token;
}

/** The outcome a token stands for, if it is still kept and belongs to this tool. */
export function readOutcome(
	kind: ToolKind,
	token: string | undefined,
	cache: TtlCache<ToolOutcome> = OUTCOMES,
): ToolOutcome | null {
	if (!token || !TOKEN.test(token)) return null;
	const outcome = cache.get(token);
	return outcome?.kind === kind ? outcome : null;
}

export interface ToolForm<T> {
	kind: ToolKind;
	schema: z.ZodType<T>;
	/** Single-value fields, then fields that may repeat (checkboxes). */
	fields: readonly string[];
	lists?: readonly string[];
	/** Fields never shown back (the honeypot). */
	secret?: readonly string[];
	run: (data: T, clientKey: string) => Promise<unknown>;
	fallback: () => string;
}

function readValues(data: URLSearchParams, form: ToolForm<unknown>): FormValues {
	const single = form.fields.map((name) => [name, String(data.get(name) ?? "").slice(0, VALUE_MAX)] as const);
	const lists = (form.lists ?? []).map(
		(name) =>
			[
				name,
				data
					.getAll(name)
					.slice(0, LIST_MAX)
					.map((value) => String(value).slice(0, VALUE_MAX)),
			] as const,
	);
	return Object.fromEntries([...single, ...lists]);
}

function shownValues(values: FormValues, form: ToolForm<unknown>): FormValues {
	return Object.fromEntries(Object.entries(values).filter(([name]) => !form.secret?.includes(name)));
}

/** A form sent from another site is refused: nobody may run a tool in a visitor's name. */
function crossSite(request: Request): boolean {
	const origin = request.headers.get("origin");
	if (!origin || origin === "null") return origin === "null";
	try {
		return new URL(origin).host !== new URL(request.url).host;
	} catch {
		return true;
	}
}

/** The forms are sent URL-encoded (none has a file field), so multipart is refused before anything is parsed. */
function isForm(request: Request): boolean {
	return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded");
}

/** The posted fields, or the status to answer when the body is too large or unreadable. */
async function readForm(request: Request): Promise<URLSearchParams | number> {
	try {
		return new URLSearchParams(await readCapped(request, FORM_MAX_BYTES));
	} catch (error) {
		return error instanceof BodyTooLarge ? TOO_LARGE : BAD_REQUEST;
	}
}

async function outcomeOf<T>(data: URLSearchParams, request: Request, form: ToolForm<T>): Promise<ToolOutcome> {
	const values = readValues(data, form as ToolForm<unknown>);
	const shown = shownValues(values, form as ToolForm<unknown>);
	const parsed = form.schema.safeParse(values);
	if (!parsed.success) return { kind: form.kind, values: shown, error: formError(parsed.error, form.fallback()) };
	try {
		const result = await form.run(parsed.data, clientAddress(request.headers));
		return { kind: form.kind, values: shown, result };
	} catch (cause) {
		return { kind: form.kind, values: shown, error: formError(visitorSafe(cause), form.fallback()) };
	}
}

const NETWORK_ERROR =
	/\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|CERT_|UNABLE_TO_VERIFY)|getaddrinfo|fetch failed|socket hang up|certificate/i;

/**
 * Messages written for people pass through; low-level errors (DNS, TLS, sockets, stack
 * traces) never reach a visitor: an unreachable site gets a plain sentence, anything else
 * the form's own fallback.
 */
export function visitorSafe(cause: unknown): unknown {
	if (!(cause instanceof Error)) return undefined;
	const code = (cause as { code?: unknown }).code;
	const text = `${cause.message} ${typeof code === "string" ? code : ""} ${String((cause as { cause?: unknown }).cause ?? "")}`;
	if (NETWORK_ERROR.test(text)) {
		return new Error(
			tl(
				"Impossible de joindre ce site. Vérifiez l’adresse, puis réessayez.",
				"We could not reach this site. Check the address, then try again.",
			),
		);
	}
	if (typeof code === "string" || cause.message.includes("\n    at ")) return undefined;
	return cause;
}

export interface ToolPostOptions {
	/** The page the form lives on, where the visitor is sent back. */
	page: string;
	/** Where on that page to land: the result, or the error. */
	resultAnchor: string;
	errorAnchor: string;
	cache?: TtlCache<ToolOutcome>;
}

/** Runs a posted form and sends the visitor back to its page, with the outcome's token. */
export async function handleToolPost<T>(
	request: Request,
	form: ToolForm<T>,
	options: ToolPostOptions,
): Promise<Response> {
	if (crossSite(request)) return new Response("Forbidden", { status: FORBIDDEN });
	if (!isForm(request)) return new Response("Unsupported Media Type", { status: UNSUPPORTED });
	const data = await readForm(request);
	if (typeof data === "number") return new Response(data === TOO_LARGE ? "Payload Too Large" : "Bad Request", { status: data });
	const outcome = await outcomeOf(data, request, form);
	const token = saveOutcome(outcome, options.cache);
	const anchor = outcome.error ? options.errorAnchor : options.resultAnchor;
	return new Response(null, {
		status: SEE_OTHER,
		headers: { Location: `${options.page}?r=${token}#${anchor}`, "Cache-Control": "no-store" },
	});
}

/** Field lengths, as the forms' own maxLength and minLength say. */
const LEN = {
	email: 254,
	urlMin: 3,
	url: 300,
	nameMin: 2,
	brand: 80,
	website: 200,
	needMin: 3,
	need: 160,
	short: 40,
	contact: 120,
	company: 160,
	country: 80,
	honeypot: 200,
} as const;

const email = z.string().trim().email().max(LEN.email);

export const AUDIT_FORM: ToolForm<{ url: string; email: string }> = {
	kind: "audit",
	schema: z.object({ url: z.string().trim().min(LEN.urlMin).max(LEN.url), email }),
	fields: ["url", "email"],
	run: async (data, clientKey) => {
		const { runPublicAudit } = await import("./site-audit");
		return await runPublicAudit({ ...data, clientKey });
	},
	fallback: () => tl("L’audit a échoué. Réessayez dans un instant.", "The audit failed. Try again in a moment."),
};

export const AI_CHECK_FORM: ToolForm<{ brandName: string; website: string; need: string; email: string }> = {
	kind: "ai-check",
	schema: z.object({
		brandName: z.string().trim().min(LEN.nameMin).max(LEN.brand),
		website: z.string().trim().max(LEN.website),
		need: z.string().trim().min(LEN.needMin).max(LEN.need),
		email,
	}),
	fields: ["brandName", "website", "need", "email"],
	run: async (data, clientKey) => {
		const { runPublicAiCheck } = await import("./ai-check");
		return await runPublicAiCheck({ ...data, clientKey });
	},
	fallback: () => tl("Le test a échoué. Réessayez dans un instant.", "The check failed. Try again in a moment."),
};

const optional = (max: number) => z.string().trim().max(max).default("");

const QUOTE_SCHEMA = z.object({
	offer: z.string().max(LEN.short),
	contactName: z.string().trim().min(LEN.nameMin).max(LEN.contact),
	contactEmail: email,
	contactPhone: optional(LEN.short),
	company: z.string().trim().min(LEN.nameMin).max(LEN.company),
	website: optional(LEN.url),
	country: optional(LEN.country),
	interests: z.array(z.string().max(LEN.short)).max(LIST_MAX).default([]),
	message: optional(VALUE_MAX),
	/** Hidden field: people leave it empty, bots fill it. */
	hp: optional(LEN.honeypot),
});

export const QUOTE_FORM: ToolForm<z.infer<typeof QUOTE_SCHEMA>> = {
	kind: "quote",
	schema: QUOTE_SCHEMA,
	fields: ["offer", "contactName", "company", "contactEmail", "contactPhone", "website", "country", "message", "hp"],
	lists: ["interests"],
	secret: ["hp"],
	run: async (data, clientKey) => {
		const { submitPublicQuote } = await import("./geo-services-public");
		return await submitPublicQuote(data, clientKey);
	},
	fallback: () => tl("L’envoi a échoué. Réessayez ou écrivez-nous.", "Sending failed. Try again or email us."),
};
