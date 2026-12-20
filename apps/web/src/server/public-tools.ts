/**
 * The public site's forms (free audit, AI check, services quote) as plain HTML
 * forms that post to their own page: they work with no JavaScript at all. A
 * result is kept for half an hour under a random token and the visitor is sent
 * to the page with that token (post/redirect/get), so a reload never sends the
 * form twice. A refused form (invalid field, limit reached) is drawn at once in
 * the answer to the post, with what the visitor typed: nothing is kept for it.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { tl } from "@workspace/i18n";
import { z } from "zod";
import { NOT_KEPT_HEADERS } from "@/marketing/delivery-meta";
import { TtlCache } from "@/marketing/lru";
import { type FormError, formError } from "@/marketing/tools/form-error";
import { clientAddress } from "./client-address";

import { BodyTooLarge, readCapped } from "./read-capped";
import { CAPTCHA_FIELD, verifyCaptcha } from "./turnstile";
import { VisitorError } from "./visitor-error";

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
/** Results one visitor's address may have kept at once; past that, their oldest goes first. */
const KEPT_PER_CLIENT = 10;
/** A result larger than this is shown at once rather than kept. */
export const OUTCOME_MAX_BYTES = 128 * 1024;
const LIST_MAX = 12;
const SEE_OTHER = 303;
const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const TOO_LARGE = 413;
const UNSUPPORTED = 415;
const UNPROCESSABLE = 422;
const FAILED = 500;
/** The longest form (the quote, with its 3,000-character message) is well under this once encoded. */
export const FORM_MAX_BYTES = 64 * 1024;

// A token as minted below: matches "Qm9uam91ci1tb25kZS0xMjM0", rejects "../x" and "a b".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%7B16%2C64%7D%24&flags=&testString=Qm9uam91ci1tb25kZS0xMjM0%0A..%2Fx%0Aa%20b
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export interface OutcomeStoreOptions {
	max?: number;
	ttlMs?: number;
	perClient?: number;
	now?: () => number;
}

/** Results kept under their token, at most `perClient` per visitor address so one address cannot push out the others'. */
export class OutcomeStore {
	readonly #cache: TtlCache<ToolOutcome>;
	readonly #byClient = new Map<string, string[]>();
	readonly #max: number;
	readonly #perClient: number;

	constructor({
		max = KEPT_OUTCOMES,
		ttlMs = KEPT_MINUTES * MS_PER_MINUTE,
		perClient = KEPT_PER_CLIENT,
		now,
	}: OutcomeStoreOptions = {}) {
		this.#cache = new TtlCache<ToolOutcome>({ max, ttlMs, now });
		this.#max = max;
		this.#perClient = perClient;
	}

	save(outcome: ToolOutcome, client: string): string {
		const token = randomBytes(TOKEN_BYTES).toString("base64url");
		const live = (this.#byClient.get(client) ?? []).filter((kept) => this.#cache.has(kept));
		while (live.length >= this.#perClient) {
			const oldest = live.shift();
			if (oldest) this.#cache.delete(oldest);
		}
		live.push(token);
		this.#byClient.set(client, live);
		this.#cache.set(token, outcome);
		if (this.#byClient.size > this.#max) this.#forgetIdleClients();
		return token;
	}

	read(kind: ToolKind, token: string | undefined): ToolOutcome | null {
		if (!token || !TOKEN.test(token)) return null;
		const outcome = this.#cache.get(token);
		return outcome?.kind === kind ? outcome : null;
	}

	#forgetIdleClients(): void {
		for (const [client, tokens] of this.#byClient) {
			if (!tokens.some((token) => this.#cache.has(token))) this.#byClient.delete(client);
		}
	}
}

// In this process only: during a deploy's switchover (two web containers) or after a restart, a
// result's link can land where it is not kept and shows "expired"; the visitor runs the tool again.
const OUTCOMES = new OutcomeStore();

/** The outcome a token stands for, if it is still kept and belongs to this tool. */
export function readOutcome(
	kind: ToolKind,
	token: string | undefined,
	store: OutcomeStore = OUTCOMES,
): ToolOutcome | null {
	return store.read(kind, token);
}

const POSTED = new AsyncLocalStorage<ToolOutcome>();

/** While the answer to a post is drawn, the outcome it shows (read by the page's loader). */
export function postedOutcome(kind: ToolKind): ToolOutcome | null {
	const outcome = POSTED.getStore();
	return outcome?.kind === kind ? outcome : null;
}

export interface ToolForm<T> {
	kind: ToolKind;
	schema: z.ZodType<T>;
	/** Single-value fields with the longest value shown back, then fields that may repeat (checkboxes). */
	fields: Readonly<Record<string, number>>;
	lists?: Readonly<Record<string, number>>;
	/** Fields never shown back (the honeypot). */
	secret?: readonly string[];
	/** Asks for the Turnstile check when it is configured. */
	captcha?: boolean;
	/** Fields kept with a result, to fill the form again: never personal ones (e-mail, name, phone). */
	kept: readonly string[];
	run: (data: T, clientKey: string) => Promise<unknown>;
	fallback: () => string;
}

function readValues(data: URLSearchParams, form: ToolForm<unknown>): FormValues {
	const single = Object.keys(form.fields).map((name) => [name, data.get(name) ?? ""] as const);
	const lists = Object.keys(form.lists ?? {}).map((name) => [name, data.getAll(name).slice(0, LIST_MAX)] as const);
	return Object.fromEntries([...single, ...lists]);
}

/** What may be shown back: no secret field, and nothing longer than the field accepts. */
function shownValues(values: FormValues, form: ToolForm<unknown>): FormValues {
	const limits: Record<string, number> = { ...form.fields, ...form.lists };
	return Object.fromEntries(
		Object.entries(values)
			.filter(([name]) => !form.secret?.includes(name))
			.map(([name, value]) => {
				const max = limits[name] ?? 0;
				return [name, Array.isArray(value) ? value.map((one) => one.slice(0, max)) : value.slice(0, max)];
			}),
	);
}

function originOf(url: string | undefined): string | null {
	try {
		return url ? new URL(url).origin : null;
	} catch {
		return null;
	}
}

/**
 * The origins this request may come from: its own scheme and host (behind the proxy the server sees
 * http, the browser https, so the proxy's X-Forwarded-Proto counts too) and the configured site and app.
 */
function ownOrigins(request: Request): Set<string> {
	const url = new URL(request.url);
	const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
	const schemes = new Set([url.protocol, ...(forwarded === "https" || forwarded === "http" ? [`${forwarded}:`] : [])]);
	const configured = [originOf(process.env.PUBLIC_SITE_URL), originOf(process.env.APP_URL)].filter(
		(origin): origin is string => origin !== null && new URL(origin).host === url.host,
	);
	return new Set([...[...schemes].map((scheme) => `${scheme}//${url.host}`), ...configured]);
}

/**
 * A form sent from another site is refused: nobody may run a tool in a visitor's name. Browsers send
 * Origin with every form post; without it, Sec-Fetch-Site or the Referer must not name another site.
 */
function crossSite(request: Request): boolean {
	const own = ownOrigins(request);
	const origin = request.headers.get("origin");
	if (origin) return !own.has(origin);
	const fetchSite = request.headers.get("sec-fetch-site");
	if (fetchSite === "cross-site" || fetchSite === "same-site") return true;
	const referer = request.headers.get("referer");
	if (!referer) return false;
	const from = originOf(referer);
	return from === null || !own.has(from);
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

interface Answer {
	outcome: ToolOutcome;
	/** Set when the outcome is drawn at once instead of kept. */
	status?: number;
}

type CaptchaCheck = (token: string | null, remoteIp: string) => Promise<boolean>;

const captchaFailed = () =>
	tl(
		"La vérification anti-robot a échoué. Patientez un instant, puis renvoyez le formulaire.",
		"The anti-robot check failed. Wait a moment, then send the form again.",
	);

async function answerOf<T>(
	data: URLSearchParams,
	clientKey: string,
	form: ToolForm<T>,
	checkCaptcha: CaptchaCheck,
): Promise<Answer> {
	const values = readValues(data, form as ToolForm<unknown>);
	const shown = shownValues(values, form as ToolForm<unknown>);
	const parsed = form.schema.safeParse(values);
	if (!parsed.success) {
		return {
			outcome: { kind: form.kind, values: shown, error: formError(parsed.error, form.fallback()) },
			status: UNPROCESSABLE,
		};
	}
	if (form.captcha && !(await checkCaptcha(data.get(CAPTCHA_FIELD), clientKey))) {
		return { outcome: { kind: form.kind, values: shown, error: { message: captchaFailed() } }, status: UNPROCESSABLE };
	}
	try {
		const result = await form.run(parsed.data, clientKey);
		const kept = Object.fromEntries(Object.entries(shown).filter(([name]) => form.kept.includes(name)));
		return { outcome: { kind: form.kind, values: kept, result } };
	} catch (cause) {
		const safe = visitorSafe(cause);
		if (!safe) console.error(`[public-tools] ${form.kind} failed`, cause);
		return {
			outcome: { kind: form.kind, values: shown, error: formError(safe, form.fallback()) },
			status: safe?.status ?? FAILED,
		};
	}
}

const NETWORK_ERROR =
	/\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|CERT_|UNABLE_TO_VERIFY)|getaddrinfo|fetch failed|socket hang up|certificate/i;

/**
 * Only errors written for visitors (VisitorError) reach them. Anything else (a database
 * error whose message holds the query and its values, a stack trace…) gives the form's
 * own fallback, except an unreachable site, which gets a plain sentence.
 */
export function visitorSafe(cause: unknown): VisitorError | undefined {
	if (cause instanceof VisitorError) return cause;
	if (!(cause instanceof Error)) return undefined;
	const code = (cause as { code?: unknown }).code;
	const text = `${cause.message} ${typeof code === "string" ? code : ""} ${String((cause as { cause?: unknown }).cause ?? "")}`;
	if (!NETWORK_ERROR.test(text)) return undefined;
	return new VisitorError(
		tl(
			"Impossible de joindre ce site. Vérifiez l’adresse, puis réessayez.",
			"We could not reach this site. Check the address, then try again.",
		),
	);
}

export interface ToolPostOptions {
	/** The page the form lives on, where the visitor is sent back. */
	page: string;
	/** Where on that page to land with a result. */
	resultAnchor: string;
	/** Draws the page for this request (the route handler's `next`); the loader reads postedOutcome(). */
	render: () => unknown;
	store?: OutcomeStore;
	checkCaptcha?: CaptchaCheck;
}

function responseOf(rendered: unknown): Response | null {
	if (rendered instanceof Response) return rendered;
	const inner = (rendered as { response?: unknown } | null)?.response;
	return inner instanceof Response ? inner : null;
}

/** The page drawn with this outcome, as the answer to the post itself. */
async function drawn(outcome: ToolOutcome, status: number, render: () => unknown): Promise<Response> {
	const page = responseOf(await POSTED.run(outcome, render));
	if (!page) return new Response("Internal Server Error", { status: 500 });
	const headers = new Headers(page.headers);
	for (const [name, value] of Object.entries(NOT_KEPT_HEADERS)) headers.set(name, value);
	return new Response(page.body, { status, headers });
}

function fits(outcome: ToolOutcome): boolean {
	return Buffer.byteLength(JSON.stringify(outcome)) <= OUTCOME_MAX_BYTES;
}

/** Runs a posted form: a result is kept and the visitor sent to it; a refusal is drawn at once. */
export async function handleToolPost<T>(
	request: Request,
	form: ToolForm<T>,
	options: ToolPostOptions,
): Promise<Response> {
	if (crossSite(request)) return new Response("Forbidden", { status: FORBIDDEN });
	if (!isForm(request)) return new Response("Unsupported Media Type", { status: UNSUPPORTED });
	const data = await readForm(request);
	if (typeof data === "number")
		return new Response(data === TOO_LARGE ? "Payload Too Large" : "Bad Request", { status: data });
	const clientKey = clientAddress(request.headers);
	const { outcome, status } = await answerOf(data, clientKey, form, options.checkCaptcha ?? verifyCaptcha);
	if (status !== undefined || !fits(outcome)) return await drawn(outcome, status ?? 200, options.render);
	const token = (options.store ?? OUTCOMES).save(outcome, clientKey);
	return new Response(null, {
		status: SEE_OTHER,
		headers: { Location: `${options.page}?r=${token}#${options.resultAnchor}`, "Cache-Control": "no-store" },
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
	message: 3000,
} as const;

const email = z.string().trim().email().max(LEN.email);

export const AUDIT_FORM: ToolForm<{ url: string; email: string }> = {
	kind: "audit",
	captcha: true,
	schema: z.object({ url: z.string().trim().min(LEN.urlMin).max(LEN.url), email }),
	fields: { url: LEN.url, email: LEN.email },
	kept: ["url"],
	run: async (data, clientKey) => {
		const { runPublicAudit } = await import("./site-audit");
		return await runPublicAudit({ ...data, clientKey });
	},
	fallback: () => tl("L’audit a échoué. Réessayez dans un instant.", "The audit failed. Try again in a moment."),
};

export const AI_CHECK_FORM: ToolForm<{ brandName: string; website: string; need: string; email: string }> = {
	kind: "ai-check",
	captcha: true,
	schema: z.object({
		brandName: z.string().trim().min(LEN.nameMin).max(LEN.brand),
		website: z.string().trim().max(LEN.website),
		need: z.string().trim().min(LEN.needMin).max(LEN.need),
		email,
	}),
	fields: { brandName: LEN.brand, website: LEN.website, need: LEN.need, email: LEN.email },
	kept: ["brandName", "website", "need"],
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
	message: optional(LEN.message),
	/** Hidden field: people leave it empty, bots fill it. */
	hp: optional(LEN.honeypot),
});

export const QUOTE_FORM: ToolForm<z.infer<typeof QUOTE_SCHEMA>> = {
	kind: "quote",
	captcha: true,
	schema: QUOTE_SCHEMA,
	fields: {
		offer: LEN.short,
		contactName: LEN.contact,
		company: LEN.company,
		contactEmail: LEN.email,
		contactPhone: LEN.short,
		website: LEN.url,
		country: LEN.country,
		message: LEN.message,
		hp: LEN.honeypot,
	},
	lists: { interests: LEN.short },
	kept: [],
	secret: ["hp"],
	run: async (data, clientKey) => {
		const { submitPublicQuote } = await import("./geo-services-public");
		return await submitPublicQuote(data, clientKey);
	},
	fallback: () => tl("L’envoi a échoué. Réessayez ou écrivez-nous.", "Sending failed. Try again or email us."),
};
