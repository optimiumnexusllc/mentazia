/**
 * AI traffic from a website's own access logs: which AI crawlers read the site
 * (and which pages fail for them), and how many human visits AI assistants send.
 *
 * Browser-safe and streaming: the app parses the file in the visitor's browser,
 * line by line, so logs (which hold visitors' IP addresses) never leave their
 * machine. Reads Nginx/Apache combined logs, Caddy JSON and Cloudflare JSON.
 */

import { AI_CRAWLERS, type CrawlerSpec } from "../site-audit/crawlers";

export interface LogEntry {
	path: string;
	status: number;
	userAgent: string;
	referrer: string;
	/** UTC day, YYYY-MM-DD; empty when the line has no readable time. */
	day: string;
}

const MONTHS: Record<string, string> = {
	Jan: "01",
	Feb: "02",
	Mar: "03",
	Apr: "04",
	May: "05",
	Jun: "06",
	Jul: "07",
	Aug: "08",
	Sep: "09",
	Oct: "10",
	Nov: "11",
	Dec: "12",
};

// 1.2.3.4 - - [10/Oct/2026:13:55:36 +0000] "GET /path HTTP/1.1" 200 2326 "referrer" "user agent"
const COMBINED =
	/^\S+ \S+ \S+ \[(\d{2})\/(\w{3})\/(\d{4}):[^\]]*\] "(?:[A-Z]+ )?([^ "]*)[^"]*" (\d{3}) \S+(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?/;

function dayFromEpoch(value: unknown): string {
	const n = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(n) || n <= 0) return "";
	// Seconds, milliseconds or nanoseconds, depending on the server.
	const ms = n > 1e17 ? n / 1e6 : n > 1e12 ? n : n * 1000;
	const date = new Date(ms);
	return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function dayFromIso(value: unknown): string {
	if (typeof value !== "string") return "";
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function header(headers: unknown, name: string): string {
	if (!headers || typeof headers !== "object") return "";
	for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
		if (key.toLowerCase() !== name) continue;
		return Array.isArray(value) ? String(value[0] ?? "") : String(value ?? "");
	}
	return "";
}

function parseJson(line: string): LogEntry | null {
	let record: Record<string, unknown>;
	try {
		record = JSON.parse(line);
	} catch {
		return null;
	}
	// Caddy: { ts, status, request: { uri, headers: { "User-Agent": [..], Referer: [..] } } }
	const request = record.request as Record<string, unknown> | undefined;
	if (request && typeof request === "object") {
		return {
			path: String(request.uri ?? ""),
			status: Number(record.status ?? 0),
			userAgent: header(request.headers, "user-agent"),
			referrer: header(request.headers, "referer"),
			day: dayFromEpoch(record.ts),
		};
	}
	// Cloudflare Logpush (HTTP requests dataset).
	if ("ClientRequestPath" in record || "ClientRequestURI" in record) {
		return {
			path: String(record.ClientRequestURI ?? record.ClientRequestPath ?? ""),
			status: Number(record.EdgeResponseStatus ?? record.OriginResponseStatus ?? 0),
			userAgent: String(record.ClientRequestUserAgent ?? ""),
			referrer: String(record.ClientRequestReferer ?? ""),
			day: dayFromEpoch(record.EdgeStartTimestamp) || dayFromIso(record.EdgeStartTimestamp),
		};
	}
	return null;
}

export function parseLogLine(line: string): LogEntry | null {
	const trimmed = line.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith("{")) return parseJson(trimmed);
	// `docker compose logs` prefixes each line with the container: "caddy-1  | {...}".
	const prefixed = /^\S+\s+\|\s+(\{.*)$/.exec(trimmed);
	if (prefixed) return parseJson(prefixed[1]);
	const match = COMBINED.exec(trimmed);
	if (!match) return null;
	const [, dd, mon, yyyy, path, status, referrer = "", userAgent = ""] = match;
	const month = MONTHS[mon];
	return {
		path,
		status: Number(status),
		userAgent,
		referrer: referrer === "-" ? "" : referrer,
		day: month ? `${yyyy}-${month}-${dd}` : "",
	};
}

/** Longest tokens first, so "ChatGPT-User" is not taken for a shorter name it contains. */
const CRAWLER_MATCHERS = [...AI_CRAWLERS]
	.sort((a, b) => b.userAgent.length - a.userAgent.length)
	.map((spec) => ({ spec, token: spec.userAgent.toLowerCase() }));

export function crawlerFor(userAgent: string): CrawlerSpec | null {
	const ua = userAgent.toLowerCase();
	return CRAWLER_MATCHERS.find((m) => ua.includes(m.token))?.spec ?? null;
}

export interface AiSource {
	id: string;
	label: string;
}

const SOURCES: Array<{ hosts: string[]; source: AiSource }> = [
	{ hosts: ["chatgpt.com", "chat.openai.com"], source: { id: "chatgpt", label: "ChatGPT" } },
	{ hosts: ["perplexity.ai"], source: { id: "perplexity", label: "Perplexity" } },
	{ hosts: ["gemini.google.com", "bard.google.com"], source: { id: "gemini", label: "Gemini" } },
	{ hosts: ["copilot.microsoft.com", "copilot.cloud.microsoft"], source: { id: "copilot", label: "Copilot" } },
	{ hosts: ["claude.ai"], source: { id: "claude", label: "Claude" } },
	{ hosts: ["chat.mistral.ai"], source: { id: "mistral", label: "Le Chat (Mistral)" } },
	{ hosts: ["chat.deepseek.com"], source: { id: "deepseek", label: "DeepSeek" } },
	{ hosts: ["meta.ai"], source: { id: "meta", label: "Meta AI" } },
	{ hosts: ["grok.com"], source: { id: "grok", label: "Grok" } },
	{ hosts: ["you.com"], source: { id: "you", label: "You.com" } },
];

function sourceForHost(host: string): AiSource | null {
	const h = host.toLowerCase().replace(/^www\./, "");
	return SOURCES.find((s) => s.hosts.some((known) => h === known || h.endsWith(`.${known}`)))?.source ?? null;
}

/**
 * The assistant a human visit came from: its Referer, or the utm_source tag that
 * ChatGPT and Perplexity add to the links they show.
 */
export function aiSourceFor(entry: Pick<LogEntry, "referrer" | "path">): AiSource | null {
	if (entry.referrer) {
		try {
			const fromReferrer = sourceForHost(new URL(entry.referrer).hostname);
			if (fromReferrer) return fromReferrer;
		} catch {
			// Not a URL; fall through to the query tag.
		}
	}
	const query = entry.path.split("?")[1];
	if (!query) return null;
	const utm = new URLSearchParams(query).get("utm_source");
	return utm ? sourceForHost(utm) : null;
}

/** Path without query or fragment, so "/pricing?x=1" and "/pricing" count as one page. */
export function pagePath(path: string): string {
	const bare = path.split(/[?#]/)[0] || "/";
	return bare.length > 200 ? `${bare.slice(0, 197)}…` : bare;
}

/** Requests for assets say nothing about which content AI reads. */
const ASSET = /\.(?:css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mp3)$/i;

const MAX_KEYS = 5_000;

function bump(map: Map<string, number>, key: string, by = 1): void {
	if (!map.has(key) && map.size >= MAX_KEYS) return;
	map.set(key, (map.get(key) ?? 0) + by);
}

function top(map: Map<string, number>, limit: number): Array<{ key: string; count: number }> {
	return [...map.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, limit)
		.map(([key, count]) => ({ key, count }));
}

export interface CrawlerStats extends CrawlerSpec {
	hits: number;
	/** 4xx and 5xx answers: pages this crawler tried to read and couldn't. */
	errors: number;
	lastDay: string;
}

export interface AiTrafficReport {
	lines: number;
	parsed: number;
	firstDay: string;
	lastDay: string;
	crawlerHits: number;
	answerHits: number;
	trainingHits: number;
	crawlerErrors: number;
	referralVisits: number;
	crawlers: CrawlerStats[];
	sources: Array<AiSource & { visits: number }>;
	pagesRead: Array<{ key: string; count: number }>;
	failingPages: Array<{ key: string; count: number }>;
	landingPages: Array<{ key: string; count: number }>;
	days: Array<{ day: string; crawlerHits: number; referralVisits: number }>;
}

/** Feed it lines (in any order), then read `report()`. Memory stays bounded whatever the file size. */
export class AiTrafficAggregator {
	private lines = 0;
	private parsed = 0;
	private firstDay = "";
	private lastDay = "";
	private readonly crawlers = new Map<string, CrawlerStats>();
	private readonly sources = new Map<string, number>();
	private readonly pagesRead = new Map<string, number>();
	private readonly failingPages = new Map<string, number>();
	private readonly landingPages = new Map<string, number>();
	private readonly days = new Map<string, { crawlerHits: number; referralVisits: number }>();

	add(line: string): void {
		this.lines += 1;
		const entry = parseLogLine(line);
		if (!entry) return;
		this.parsed += 1;
		if (entry.day) {
			if (!this.firstDay || entry.day < this.firstDay) this.firstDay = entry.day;
			if (!this.lastDay || entry.day > this.lastDay) this.lastDay = entry.day;
		}
		const crawler = crawlerFor(entry.userAgent);
		if (crawler) {
			this.addCrawlerHit(crawler, entry);
			return;
		}
		const source = aiSourceFor(entry);
		if (source && !ASSET.test(pagePath(entry.path))) this.addReferral(source, entry);
	}

	private dayBucket(day: string) {
		const bucket = this.days.get(day) ?? { crawlerHits: 0, referralVisits: 0 };
		if (!this.days.has(day) && this.days.size < 1_000) this.days.set(day, bucket);
		return bucket;
	}

	private addCrawlerHit(crawler: CrawlerSpec, entry: LogEntry): void {
		const stats = this.crawlers.get(crawler.id) ?? { ...crawler, hits: 0, errors: 0, lastDay: "" };
		stats.hits += 1;
		const page = pagePath(entry.path);
		const failed = entry.status >= 400;
		if (failed) stats.errors += 1;
		if (entry.day > stats.lastDay) stats.lastDay = entry.day;
		this.crawlers.set(crawler.id, stats);
		if (!ASSET.test(page)) {
			if (failed) bump(this.failingPages, `${entry.status} ${page}`);
			else bump(this.pagesRead, page);
		}
		if (entry.day) this.dayBucket(entry.day).crawlerHits += 1;
	}

	private addReferral(source: AiSource, entry: LogEntry): void {
		bump(this.sources, source.id);
		bump(this.landingPages, pagePath(entry.path));
		if (entry.day) this.dayBucket(entry.day).referralVisits += 1;
	}

	report(): AiTrafficReport {
		const crawlers = [...this.crawlers.values()].sort((a, b) => b.hits - a.hits);
		const sum = (role?: CrawlerSpec["role"]) =>
			crawlers.filter((c) => !role || c.role === role).reduce((total, c) => total + c.hits, 0);
		const labels = new Map(SOURCES.map(({ source }) => [source.id, source]));
		const sources = top(this.sources, 20).map(({ key, count }) => ({
			...(labels.get(key) ?? { id: key, label: key }),
			visits: count,
		}));
		return {
			lines: this.lines,
			parsed: this.parsed,
			firstDay: this.firstDay,
			lastDay: this.lastDay,
			crawlerHits: sum(),
			answerHits: sum("answers"),
			trainingHits: sum("training"),
			crawlerErrors: crawlers.reduce((total, c) => total + c.errors, 0),
			referralVisits: sources.reduce((total, s) => total + s.visits, 0),
			crawlers,
			sources,
			pagesRead: top(this.pagesRead, 15),
			failingPages: top(this.failingPages, 15),
			landingPages: top(this.landingPages, 15),
			days: [...this.days.entries()]
				.sort((a, b) => a[0].localeCompare(b[0]))
				.map(([day, counts]) => ({ day, ...counts })),
		};
	}
}
