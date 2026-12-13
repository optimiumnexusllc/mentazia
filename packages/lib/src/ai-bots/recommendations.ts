/**
 * What to do about what the crawlers met, each with the rule or file to paste: a firewall rule that lets a blocked
 * answer crawler through, the robots.txt lines that open a page to it, the pages to fix or redirect first. The same
 * robots.txt reading and fix format as the site audit, so both pages give the same advice. Wording is left to the UI.
 */

import type { AuditFix } from "../site-audit/fixes";
import { catalogEntry } from "./catalog";
import type { CrawlerRow, PageFreshness } from "./insights";
import type { RobotsReport } from "./robots-check";

export type RecommendationKind =
	| "firewall-block"
	| "robots-block"
	| "server-errors"
	| "missing-pages"
	| "redirects"
	| "stale-pages"
	| "never-read"
	| "slow"
	| "impostors";

export interface Recommendation {
	kind: RecommendationKind;
	severity: "critical" | "warning" | "info";
	/** Crawler names, paths or figures the UI puts in its sentence. */
	crawlers: string[];
	paths: string[];
	count: number;
	fix: Pick<AuditFix, "target" | "language" | "content"> | null;
	/** For firewall rules: where to paste it. */
	fixTarget?: "cloudflare" | "robots";
}

export interface RecommendationInput {
	crawlers: CrawlerRow[];
	robots: RobotsReport;
	errorPages: Array<{ path: string; status: number; hits: number }>;
	redirectPages: Array<{ path: string; status: number; hits: number }>;
	stalePages: PageFreshness[];
	neverRead: Array<{ path: string }>;
}

const SERVER_ERROR = 500;
const SLOW_MS = 2_000;
const MIN_IMPOSTORS = 10;
const MIN_REDIRECT_HITS = 10;
const MAX_PATHS = 5;

const isAnswer = (row: { kind: string }) => row.kind !== "training";

/**
 * A Cloudflare custom rule (Security → WAF → Custom rules, action "Skip") that lets the named crawlers through, but
 * only when Cloudflare itself recognizes them as verified bots, so impostors stay blocked.
 */
function uaClause(tokens: string[]): string {
	return tokens.map((token) => `lower(http.user_agent) contains "${token.toLowerCase()}"`).join(" or ");
}

export function cloudflareAllowRule(tokens: string[]): string {
	const agents = uaClause(tokens);
	return [
		`# Cloudflare → Security → WAF → Custom rules → Create rule`,
		`# Name: Allow AI answer crawlers (Mentazia)`,
		`# Action: Skip → All remaining custom rules, Rate limiting rules, Managed rules, Super Bot Fight Mode`,
		`# Place it first in the list.`,
		`(cf.client.bot and (${agents}))`,
	].join("\n");
}

/** The opposite: block requests that claim to be one of these crawlers without being a verified bot. */
export function cloudflareBlockImpostorsRule(tokens: string[]): string {
	const agents = uaClause(tokens);
	return [
		`# Cloudflare → Security → WAF → Custom rules → Create rule`,
		`# Name: Block AI crawler impostors (Mentazia)`,
		`# Action: Block`,
		`(not cf.client.bot and (${agents}))`,
	].join("\n");
}

export function robotsAllowLines(tokens: string[], paths: string[]): string {
	const allows = paths.length ? paths.map((path) => `Allow: ${path}`) : ["Allow: /"];
	return `${tokens.flatMap((token) => [`User-agent: ${token}`, ...allows, ""]).join("\n")}`;
}

function firewall(input: RecommendationInput): Recommendation[] {
	const blocked = input.crawlers.filter((row) => isAnswer(row) && row.blocked > 0);
	if (!blocked.length) return [];
	const names = blocked.map((row) => row.name);
	const tokens = blocked.flatMap((row) => catalogEntry(row.id)?.tokens.slice(0, 1) ?? []);
	if (!tokens.length) return [];
	return [
		{
			kind: "firewall-block",
			severity: "critical",
			crawlers: names,
			paths: [],
			count: blocked.reduce((sum, row) => sum + row.blocked, 0),
			fix: { target: "Cloudflare WAF", language: "text", content: cloudflareAllowRule(tokens) },
			fixTarget: "cloudflare",
		},
	];
}

function robots(input: RecommendationInput): Recommendation[] {
	const findings = input.robots.findings.filter((finding) => finding.kind !== "training");
	if (!findings.length) return [];
	const tokens = findings.flatMap((finding) => catalogEntry(finding.crawlerId)?.robotsTokens.slice(0, 1) ?? []);
	const paths = [...new Set(findings.flatMap((finding) => (finding.blockedAll ? [] : finding.blockedPaths)))];
	return [
		{
			kind: "robots-block",
			severity: findings.some((finding) => finding.blockedAll) ? "critical" : "warning",
			crawlers: findings.map((finding) => finding.name),
			paths: paths.slice(0, MAX_PATHS),
			count: findings.length,
			fix: { target: "/robots.txt", language: "text", content: robotsAllowLines(tokens, paths) },
			fixTarget: "robots",
		},
	];
}

function errors(input: RecommendationInput): Recommendation[] {
	const server = input.errorPages.filter((page) => page.status >= SERVER_ERROR);
	const missing = input.errorPages.filter((page) => page.status < SERVER_ERROR);
	const make = (kind: RecommendationKind, pages: typeof server, severity: Recommendation["severity"]) =>
		pages.length
			? [
					{
						kind,
						severity,
						crawlers: [],
						paths: pages.slice(0, MAX_PATHS).map((page) => `${page.status} ${page.path}`),
						count: pages.reduce((sum, page) => sum + page.hits, 0),
						fix: null,
					},
				]
			: [];
	return [...make("server-errors", server, "critical"), ...make("missing-pages", missing, "warning")];
}

function redirects(input: RecommendationInput): Recommendation[] {
	const pages = input.redirectPages.filter((page) => page.hits >= MIN_REDIRECT_HITS);
	if (!pages.length) return [];
	return [
		{
			kind: "redirects",
			severity: "info",
			crawlers: [],
			paths: pages.slice(0, MAX_PATHS).map((page) => `${page.status} ${page.path}`),
			count: pages.reduce((sum, page) => sum + page.hits, 0),
			fix: null,
		},
	];
}

function pages(input: RecommendationInput): Recommendation[] {
	const list: Recommendation[] = [];
	if (input.stalePages.length) {
		list.push({
			kind: "stale-pages",
			severity: "warning",
			crawlers: [],
			paths: input.stalePages.slice(0, MAX_PATHS).map((page) => page.path),
			count: input.stalePages.length,
			fix: null,
		});
	}
	if (input.neverRead.length) {
		list.push({
			kind: "never-read",
			severity: "info",
			crawlers: [],
			paths: input.neverRead.slice(0, MAX_PATHS).map((page) => page.path),
			count: input.neverRead.length,
			fix: null,
		});
	}
	return list;
}

function slowAndImpostors(input: RecommendationInput): Recommendation[] {
	const slow = input.crawlers.filter((row) => isAnswer(row) && (row.avgMs ?? 0) > SLOW_MS);
	const spoofed = input.crawlers.filter((row) => row.spoofed >= MIN_IMPOSTORS);
	const list: Recommendation[] = [];
	if (slow.length) {
		list.push({
			kind: "slow",
			severity: "warning",
			crawlers: slow.map((row) => row.name),
			paths: [],
			count: Math.max(...slow.map((row) => row.avgMs ?? 0)),
			fix: null,
		});
	}
	if (spoofed.length) {
		const names = spoofed.map((row) => row.name);
		const tokens = spoofed.flatMap((row) => catalogEntry(row.id)?.tokens.slice(0, 1) ?? []);
		list.push({
			kind: "impostors",
			severity: "info",
			crawlers: names,
			paths: [],
			count: spoofed.reduce((sum, row) => sum + row.spoofed, 0),
			fix: { target: "Cloudflare WAF", language: "text", content: cloudflareBlockImpostorsRule(tokens) },
			fixTarget: "cloudflare",
		});
	}
	return list;
}

const SEVERITIES: ReadonlyArray<Recommendation["severity"]> = ["critical", "warning", "info"];

export function recommendations(input: RecommendationInput): Recommendation[] {
	return [
		...firewall(input),
		...robots(input),
		...errors(input),
		...redirects(input),
		...pages(input),
		...slowAndImpostors(input),
	].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
}
