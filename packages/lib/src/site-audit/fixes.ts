import type { AuditCheck, CheckId, SiteAuditResult } from "./audit";

/**
 * Turns an audit's findings into files a site owner can paste as they are: the
 * robots.txt rules that let answer engines in, a first llms.txt, and an
 * Organization JSON-LD block. Built from what the audit already read, so it costs
 * nothing and works the moment the audit finishes.
 */

export type FixKind = "robots-txt" | "llms-txt" | "json-ld";

export interface AuditFix {
	kind: FixKind;
	/** Where the snippet goes, as a path or "<head>". */
	target: string;
	language: "text" | "markdown" | "html";
	content: string;
}

function find(result: SiteAuditResult, id: CheckId): AuditCheck | undefined {
	return result.checks.find((check) => check.id === id);
}

function text(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

function originOf(result: SiteAuditResult): string {
	try {
		return new URL(result.finalUrl ?? result.url).origin;
	} catch {
		return result.url;
	}
}

/** "Acme | Best widgets in Abidjan" → "Acme"; falls back to the bare host. */
export function siteNameFrom(title: string, origin: string): string {
	const first = title.split(/\s+[|–—·:-]\s+/)[0]?.trim();
	if (first && first.length <= 60) return first;
	return new URL(origin).hostname.replace(/^www\./, "");
}

function robotsFix(result: SiteAuditResult, origin: string): AuditFix | null {
	const crawlers = find(result, "answer-crawlers");
	const sitemap = find(result, "sitemap");
	const robots = find(result, "robots-txt");
	const blocked = Array.isArray(crawlers?.details.blocked) ? (crawlers.details.blocked as string[]) : [];
	const needsSitemap = sitemap?.status !== "pass";
	if (blocked.length === 0 && !needsSitemap && robots?.status === "pass") return null;

	const lines: string[] = [];
	if (blocked.length > 0) {
		lines.push("# Let AI answer engines read the site so they can cite it");
		for (const agent of blocked) lines.push(`User-agent: ${agent}`);
		lines.push("Allow: /", "");
	}
	if (robots?.status !== "pass") lines.push("User-agent: *", "Allow: /", "");
	const sitemapUrl = text(sitemap?.details.url) || `${origin}/sitemap.xml`;
	lines.push(`Sitemap: ${sitemapUrl}`);
	return { kind: "robots-txt", target: "/robots.txt", language: "text", content: `${lines.join("\n")}\n` };
}

function llmsFix(result: SiteAuditResult, origin: string, name: string, description: string): AuditFix | null {
	if (find(result, "llms-txt")?.status === "pass") return null;
	const sitemap = text(find(result, "sitemap")?.details.url);
	const lines = [
		`# ${name}`,
		"",
		`> ${description || `Official website of ${name}.`}`,
		"",
		"## Key pages",
		"",
		`- [Home](${origin}/): ${description || name}`,
		...(sitemap ? [`- [Sitemap](${sitemap}): every public page`] : []),
		"",
		"## About",
		"",
		`- Official site: ${origin}`,
		"- Add your products, pricing, FAQ and contact pages here, one link per line.",
	];
	return { kind: "llms-txt", target: "/llms.txt", language: "markdown", content: `${lines.join("\n")}\n` };
}

function jsonLdFix(result: SiteAuditResult, origin: string, name: string, description: string): AuditFix | null {
	if (find(result, "structured-data")?.status === "pass") return null;
	const data = {
		"@context": "https://schema.org",
		"@type": "Organization",
		name,
		url: `${origin}/`,
		...(description ? { description } : {}),
		logo: `${origin}/logo.png`,
		sameAs: [],
	};
	const content = `<script type="application/ld+json">\n${JSON.stringify(data, null, 2)}\n</script>\n`;
	return { kind: "json-ld", target: "<head>", language: "html", content };
}

export function generateFixes(result: SiteAuditResult): AuditFix[] {
	const origin = originOf(result);
	const meta = find(result, "meta");
	const name = siteNameFrom(text(meta?.details.title), origin);
	const description = text(meta?.details.description);
	return [
		robotsFix(result, origin),
		llmsFix(result, origin, name, description),
		jsonLdFix(result, origin, name, description),
	].filter((fix): fix is AuditFix => fix !== null);
}
