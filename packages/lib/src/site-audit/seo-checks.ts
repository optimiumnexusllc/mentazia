/**
 * The technical SEO checks that decide whether search engines (and so the AI
 * assistants built on their indexes) take a page as it is meant: its canonical
 * address, its language versions, its links, and its speed.
 *
 * Parsing is pure and tested on its own; the two checks that need the network
 * (broken links, speed) take their results as input.
 */

import { decodeEntities } from "./html";

export type SeoCheckStatus = "pass" | "warn" | "fail";

export interface SeoCheckResult {
	status: SeoCheckStatus;
	details: Record<string, string | number | boolean | string[]>;
}

interface LinkTag {
	rel: string;
	href: string;
	hreflang?: string;
}

function attribute(tag: string, name: string): string | undefined {
	const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
	const value = match?.[1] ?? match?.[2] ?? match?.[3];
	return value === undefined ? undefined : decodeEntities(value).trim();
}

/** <link> tags of the document head (the body is ignored: search engines only honor these in <head>). */
export function linkTags(html: string): LinkTag[] {
	const head = html.split(/<\/head>/i)[0] ?? html;
	const out: LinkTag[] = [];
	for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
		const rel = attribute(tag, "rel")?.toLowerCase();
		const href = attribute(tag, "href");
		if (!rel || href === undefined) continue;
		out.push({ rel, href, hreflang: attribute(tag, "hreflang") });
	}
	return out;
}

function absolute(href: string, base: string): URL | null {
	try {
		return new URL(href, base);
	} catch {
		return null;
	}
}

function sameDocument(a: URL, b: URL): boolean {
	const clean = (url: URL) => `${url.origin}${url.pathname.replace(/\/+$/, "") || "/"}${url.search}`;
	return clean(a) === clean(b);
}

/**
 * One absolute canonical, on the same site. Missing is a warning (search
 * engines then pick one themselves); several, or one pointing to another site,
 * is a warning to look at, since the page may then never be the one cited.
 */
export function canonicalCheck(html: string, pageUrl: string): SeoCheckResult {
	const canonicals = linkTags(html).filter((tag) => tag.rel.split(/\s+/).includes("canonical"));
	if (canonicals.length === 0) return { status: "warn", details: { canonical: "", issue: "missing" } };
	const values = [...new Set(canonicals.map((tag) => tag.href))];
	if (values.length > 1) return { status: "fail", details: { canonical: values, issue: "multiple" } };
	const raw = values[0] ?? "";
	const target = absolute(raw, pageUrl);
	const page = new URL(pageUrl);
	if (!target || !/^https?:$/.test(target.protocol)) {
		return { status: "fail", details: { canonical: raw, issue: "invalid" } };
	}
	if (!/^https?:\/\//i.test(raw))
		return { status: "warn", details: { canonical: target.toString(), issue: "relative" } };
	if (target.hostname.replace(/^www\./, "") !== page.hostname.replace(/^www\./, "")) {
		return { status: "warn", details: { canonical: target.toString(), issue: "other-site" } };
	}
	if (target.protocol !== page.protocol) {
		return { status: "warn", details: { canonical: target.toString(), issue: "protocol" } };
	}
	return {
		status: "pass",
		details: { canonical: target.toString(), issue: sameDocument(target, page) ? "" : "other-page" },
	};
}

const HREFLANG = /^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i;

/**
 * Language versions. A site in one language needs none, so their absence
 * passes. When declared, each must be a valid code with an absolute URL, and
 * the page must list itself (the most common mistake, which makes search
 * engines ignore the whole set).
 */
export function hreflangCheck(html: string, pageUrl: string): SeoCheckResult {
	const alternates = linkTags(html).filter(
		(tag) => tag.rel.split(/\s+/).includes("alternate") && tag.hreflang !== undefined,
	);
	if (alternates.length === 0) return { status: "pass", details: { count: 0, languages: [] } };
	const languages = alternates.map((tag) => tag.hreflang ?? "");
	const invalid = languages.filter((code) => !HREFLANG.test(code));
	const relative = alternates.filter((tag) => !/^https?:\/\//i.test(tag.href)).map((tag) => tag.href);
	const page = new URL(pageUrl);
	const selfListed = alternates.some((tag) => {
		const target = absolute(tag.href, pageUrl);
		return target ? sameDocument(target, page) : false;
	});
	const duplicates = languages.filter((code, index) => languages.indexOf(code) !== index);
	const details = {
		count: alternates.length,
		languages,
		invalid,
		relative,
		duplicates: [...new Set(duplicates)],
		selfListed,
		xDefault: languages.some((code) => code.toLowerCase() === "x-default"),
	};
	if (invalid.length > 0 || relative.length > 0) return { status: "fail", details };
	if (!selfListed || duplicates.length > 0) return { status: "warn", details };
	return { status: "pass", details };
}

const SKIPPED_EXTENSION = /\.(pdf|zip|jpe?g|png|gif|webp|svg|mp4|mp3|docx?|xlsx?|pptx?)$/i;

/** Distinct links to other pages of the same site, in page order, for the broken-link check. */
export function internalLinks(html: string, pageUrl: string, limit = 20): string[] {
	const page = new URL(pageUrl);
	const host = page.hostname.replace(/^www\./, "");
	// The same page with or without "www." is one page.
	const keyOf = (url: URL) => `${url.hostname.replace(/^www\./, "")}${url.pathname}${url.search}`;
	const seen = new Set<string>([keyOf(page)]);
	const out: string[] = [];
	for (const tag of html.match(/<a\b[^>]*>/gi) ?? []) {
		const href = attribute(tag, "href");
		if (!href || /^(#|mailto:|tel:|javascript:|data:)/i.test(href)) continue;
		const target = absolute(href, pageUrl);
		if (!target || !/^https?:$/.test(target.protocol)) continue;
		if (target.hostname.replace(/^www\./, "") !== host || SKIPPED_EXTENSION.test(target.pathname)) continue;
		target.hash = "";
		const key = keyOf(target);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(target.toString());
		if (out.length === limit) break;
	}
	return out;
}

export interface LinkStatus {
	url: string;
	/** HTTP status, or 0 when the page could not be reached at all. */
	status: number;
}

/** A broken link is a 4xx, a 5xx or no answer. One or two warn; more fail. */
export function brokenLinksCheck(results: LinkStatus[]): SeoCheckResult {
	const broken = results.filter((link) => link.status === 0 || link.status >= 400);
	const details = {
		checked: results.length,
		broken: broken.map((link) => `${link.status || "—"} ${link.url}`),
	};
	if (broken.length === 0) return { status: "pass", details };
	return { status: broken.length <= 2 && broken.length / Math.max(1, results.length) < 0.2 ? "warn" : "fail", details };
}

// ── Speed (PageSpeed Insights) ─────────────────────────────────────────────

type FieldCategory = "FAST" | "AVERAGE" | "SLOW" | "NONE";

export interface PageSpeed {
	/** Lighthouse performance score, 0–100, on a simulated mobile device. */
	score: number | null;
	/** Real Chrome users' experience (CrUX) when Google has enough of it, for this page or the whole site. */
	field: {
		source: "page" | "origin";
		overall: FieldCategory;
		lcpMs: number | null;
		inpMs: number | null;
		cls: number | null;
	} | null;
	/** Lab measurements from the same run. */
	lab: { lcpMs: number | null; cls: number | null; tbtMs: number | null };
}

interface Metric {
	percentile?: number;
	category?: string;
}

interface Experience {
	overall_category?: string;
	metrics?: Record<string, Metric | undefined>;
}

interface PsiResponse {
	loadingExperience?: Experience;
	originLoadingExperience?: Experience;
	lighthouseResult?: {
		categories?: { performance?: { score?: number | null } };
		audits?: Record<string, { numericValue?: number } | undefined>;
	};
}

function fieldFrom(experience: Experience | undefined, source: "page" | "origin"): PageSpeed["field"] {
	const metrics = experience?.metrics;
	if (!metrics || Object.keys(metrics).length === 0) return null;
	const overall = (experience?.overall_category ?? "NONE") as FieldCategory;
	const cls = metrics.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile;
	return {
		source,
		overall: ["FAST", "AVERAGE", "SLOW", "NONE"].includes(overall) ? overall : "NONE",
		lcpMs: metrics.LARGEST_CONTENTFUL_PAINT_MS?.percentile ?? null,
		inpMs: metrics.INTERACTION_TO_NEXT_PAINT?.percentile ?? null,
		// CrUX reports CLS multiplied by 100.
		cls: cls === undefined ? null : cls / 100,
	};
}

function rounded(value: number | undefined, digits = 0): number | null {
	if (value === undefined || !Number.isFinite(value)) return null;
	const factor = 10 ** digits;
	return Math.round(value * factor) / factor;
}

export function parsePageSpeed(json: unknown): PageSpeed | null {
	if (!json || typeof json !== "object") return null;
	const data = json as PsiResponse;
	const rawScore = data.lighthouseResult?.categories?.performance?.score;
	const audits = data.lighthouseResult?.audits ?? {};
	const field = fieldFrom(data.loadingExperience, "page") ?? fieldFrom(data.originLoadingExperience, "origin");
	const speed: PageSpeed = {
		score: typeof rawScore === "number" ? Math.round(rawScore * 100) : null,
		field,
		lab: {
			lcpMs: rounded(audits["largest-contentful-paint"]?.numericValue),
			cls: rounded(audits["cumulative-layout-shift"]?.numericValue, 3),
			tbtMs: rounded(audits["total-blocking-time"]?.numericValue),
		},
	};
	return speed.score === null && !speed.field ? null : speed;
}

/**
 * Real users first: when Google has field data, its verdict (Core Web Vitals)
 * decides; otherwise the lab score does (90+ good, 50+ to improve).
 */
function orMissing(value: number | null | undefined): number {
	return value ?? -1;
}

/** What the page shows next to the verdict; -1 marks a measure Google did not give. */
function speedDetails(speed: PageSpeed): SeoCheckResult["details"] {
	const field = speed.field;
	return {
		score: orMissing(speed.score),
		source: field ? field.source : "lab",
		lcpMs: orMissing(field?.lcpMs ?? speed.lab.lcpMs),
		inpMs: orMissing(field?.inpMs),
		cls: orMissing(field?.cls ?? speed.lab.cls),
		tbtMs: orMissing(speed.lab.tbtMs),
	};
}

const FIELD_STATUS: Record<string, SeoCheckStatus> = { FAST: "pass", AVERAGE: "warn", SLOW: "fail" };

export function pageSpeedCheck(speed: PageSpeed): SeoCheckResult {
	const details = speedDetails(speed);
	const fieldStatus = speed.field ? FIELD_STATUS[speed.field.overall] : undefined;
	if (fieldStatus) return { status: fieldStatus, details: { ...details, overall: speed.field?.overall ?? "" } };
	const score = speed.score ?? 0;
	return { status: score >= 90 ? "pass" : score >= 50 ? "warn" : "fail", details };
}

export const PAGESPEED_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

/**
 * Asks PageSpeed Insights for the mobile performance of a page. Google answers
 * keyless calls with 429 nearly always, so without a key this returns null and
 * the audit simply leaves speed out.
 */
export async function fetchPageSpeed(
	url: string,
	apiKey: string | undefined,
	fetcher: typeof fetch = fetch,
): Promise<PageSpeed | null> {
	if (!apiKey) return null;
	const query = new URLSearchParams({ url, strategy: "mobile", category: "performance", key: apiKey });
	try {
		const response = await fetcher(`${PAGESPEED_ENDPOINT}?${query}`, { signal: AbortSignal.timeout(60_000) });
		if (!response.ok) return null;
		return parsePageSpeed(await response.json());
	} catch {
		return null;
	}
}
