/**
 * Bearer tokens travel in some URLs (share links, feeds, webhooks, hosted
 * files, the Brand MCP). Whatever records a URL — Sentry, a log line — writes
 * this version, where the token is replaced and the route stays readable.
 */

export const REDACTED = "[token]";

/** Routes whose next path segment is a token (two for the mobile-money webhook: provider, then token). */
const TOKEN_ROUTES: ReadonlyArray<{ prefix: string[]; skip: number }> = [
	{ prefix: ["partage"], skip: 0 },
	{ prefix: ["pitch"], skip: 0 },
	{ prefix: ["badge"], skip: 0 },
	{ prefix: ["accept-invitation"], skip: 0 },
	{ prefix: ["api", "feed"], skip: 0 },
	{ prefix: ["api", "feeds"], skip: 0 },
	{ prefix: ["api", "hosted"], skip: 0 },
	{ prefix: ["api", "brand-mcp"], skip: 0 },
	{ prefix: ["api", "badge"], skip: 0 },
	{ prefix: ["api", "badge-qr"], skip: 0 },
	{ prefix: ["api", "badge-sticker"], skip: 0 },
	{ prefix: ["api", "revenue", "shopify"], skip: 0 },
	{ prefix: ["api", "mobile-money", "webhook"], skip: 1 },
	{ prefix: ["api", "auth", "reset-password"], skip: 0 },
];

// Query parameters that carry a credential: matches "token", "access_token", "code", "sig", "apikey"; keeps "page", "tab".
// https://regex101.com/?regex=token%7Ccode%7Ckey%7Csecret%7C%5Esig%24%7Csignature%7Cpassword%7C%5Estate%24&flags=i
const SECRET_PARAM = /token|code|key|secret|^sig$|signature|password|^state$/i;

// A prefixed Mentazia token in any segment: matches "mzw_Ab12…" or "elmo_xyz"; keeps "brand-settings".
// https://regex101.com/?regex=%5E%28mz%5Ba-z%5D%3F_%7Celmo_%29%5BA-Za-z0-9_-%5D%2B%24
const PREFIXED_TOKEN = /^(mz[a-z]?_|elmo_)[A-Za-z0-9_-]+$/;

function redactPath(pathname: string): string {
	const segments = pathname.split("/");
	const parts = segments.filter((segment, index) => index > 0 || segment !== "");
	const offset = segments.length - parts.length;
	const route = TOKEN_ROUTES.find(
		(candidate) =>
			parts.length > candidate.prefix.length + candidate.skip &&
			candidate.prefix.every((segment, index) => parts[index] === segment),
	);
	const tokenIndex = route ? route.prefix.length + route.skip + offset : -1;
	return segments
		.map((segment, index) => (index === tokenIndex || PREFIXED_TOKEN.test(segment) ? REDACTED : segment))
		.join("/");
}

function redactQuery(search: string): string {
	if (!search || search === "?") return search;
	const params = new URLSearchParams(search);
	const redacted = [...params.entries()].map(([name, value]) => [name, SECRET_PARAM.test(name) ? REDACTED : value]);
	return `?${new URLSearchParams(redacted).toString()}`;
}

// A URL with a scheme: matches "https://app.example.com/x", keeps "/api/feed/abc".
// https://regex101.com/?regex=%5E%5Ba-z%5D%5Ba-z0-9%2B.-%5D%2A%3A%5C%2F%5C%2F&flags=i
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:\/\//i;

/** Accepts a full URL, a path, or a path with a query string. */
export function redactUrl(value: string): string {
	try {
		const url = new URL(value, "http://redact.invalid");
		const path = `${redactPath(url.pathname)}${redactQuery(url.search)}`;
		return ABSOLUTE_URL.test(value) ? `${url.origin}${path}` : path;
	} catch {
		return value;
	}
}

const URL_KEYS = new Set(["url", "url.full", "url.path", "http.url", "http.target", "http.route", "to", "from"]);

function redactRecord<T extends Record<string, unknown> | undefined>(record: T): T {
	if (!record) return record;
	return Object.fromEntries(
		Object.entries(record).map(([key, value]) => [
			key,
			typeof value === "string" && URL_KEYS.has(key) ? redactUrl(value) : value,
		]),
	) as T;
}

interface SentryLikeEvent {
	transaction?: string;
	request?: { url?: string; query_string?: unknown };
	breadcrumbs?: Array<{ data?: Record<string, unknown>; message?: string }>;
	spans?: Array<{ description?: string; data?: Record<string, unknown> }>;
	contexts?: { trace?: { data?: Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown>;
}

/** "GET /api/feed/abc" keeps its method; a bare path is redacted whole; anything else is left alone. */
function redactLabel(label: string | undefined): string | undefined {
	if (!label) return label;
	const space = label.indexOf(" ");
	const method = space === -1 ? "" : label.slice(0, space + 1);
	const rest = space === -1 ? label : label.slice(space + 1);
	return rest.startsWith("/") ? `${method}${redactUrl(rest)}` : label;
}

/** For Sentry's beforeSend and beforeSendTransaction: the same event, with every URL it carries redacted. */
export function redactSentryEvent<T extends SentryLikeEvent>(event: T): T {
	return {
		...event,
		transaction: redactLabel(event.transaction),
		...(event.request && {
			request: {
				...event.request,
				...(event.request.url && { url: redactUrl(event.request.url) }),
				...(event.request.query_string ? { query_string: REDACTED } : {}),
			},
		}),
		...(event.breadcrumbs && {
			breadcrumbs: event.breadcrumbs.map((crumb) => ({ ...crumb, data: redactRecord(crumb.data) })),
		}),
		...(event.spans && {
			spans: event.spans.map((span) => ({
				...span,
				description: redactLabel(span.description),
				data: redactRecord(span.data),
			})),
		}),
		...(event.contexts?.trace && {
			contexts: {
				...event.contexts,
				trace: { ...event.contexts.trace, data: redactRecord(event.contexts.trace.data) },
			},
		}),
	};
}
