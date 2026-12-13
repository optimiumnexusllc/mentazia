/**
 * The site's robots.txt read against the catalog: which AI crawlers it shuts out, wholly or from the pages they
 * actually ask for. Fetched through safeFetch (the brand's website is user input) and kept an hour in memory.
 */

import { isAllowed, parseRobots, type Robots } from "../site-audit/robots";
import { normalizeAuditUrl, safeFetch } from "../site-audit/safe-fetch";
import { AI_CATALOG, type CrawlerKind, ROBOTS_ONLY_TOKENS } from "./catalog";

export interface RobotsFinding {
	crawlerId: string;
	name: string;
	kind: CrawlerKind;
	/** Disallowed from the whole site. */
	blockedAll: boolean;
	/** Of the paths checked, those it may not read. */
	blockedPaths: string[];
}

export interface RobotsReport {
	/** False when robots.txt could not be read: then nothing is blocked by it. */
	found: boolean;
	findings: RobotsFinding[];
	/** Usage tokens (Google-Extended…) the file disallows. */
	optedOut: string[];
}

const CACHE_MS = 3_600_000;
const MAX_ROBOTS_BYTES = 500_000;
const MAX_PATHS = 50;
/** The page waits for it on first load: short, and an unreachable file just means "nothing blocked". */
const ROBOTS_TIMEOUT_MS = 4_000;
const HTTP_OK = 200;
const HTML_SNIFF_BYTES = 500;
// An HTML error page served as robots.txt: "<!doctype html><HTML>" matches; "User-agent: *" does not.
// https://regex101.com/?flavor=javascript&regex=%3Chtml&flags=gim&testString=%3C!doctype%20html%3E%3CHTML%3E%0AUser-agent%3A%20*
const HTML_PAGE = /<html/i;
const cache = new Map<string, { at: number; robots: Robots | null }>();

export function clearRobotsCache(): void {
	cache.clear();
}

/** Every catalog crawler that robots.txt governs, against the root and the given paths. */
export function robotsFindings(robots: Robots | null, paths: string[] = []): RobotsReport {
	if (!robots) return { found: false, findings: [], optedOut: [] };
	const checked = [...new Set(paths)].slice(0, MAX_PATHS);
	const findings = AI_CATALOG.filter((entry) => entry.robotsTokens.length).flatMap((entry) => {
		const token = entry.robotsTokens[0] as string;
		const blockedAll = !isAllowed(robots, token, "/");
		const blockedPaths = checked.filter((path) => !isAllowed(robots, token, path));
		return blockedAll || blockedPaths.length
			? [{ crawlerId: entry.id, name: entry.name, kind: entry.kind, blockedAll, blockedPaths }]
			: [];
	});
	const optedOut = ROBOTS_ONLY_TOKENS.filter(({ token }) => !isAllowed(robots, token, "/")).map(({ token }) => token);
	return { found: true, findings, optedOut };
}

export async function fetchRobots(website: string, now = Date.now()): Promise<Robots | null> {
	let origin: string;
	try {
		origin = normalizeAuditUrl(website).origin;
	} catch {
		return null;
	}
	const cached = cache.get(origin);
	if (cached && now - cached.at < CACHE_MS) return cached.robots;
	let robots: Robots | null = null;
	try {
		const page = await safeFetch(new URL("/robots.txt", origin), {
			accept: "text/plain,*/*",
			maxBytes: MAX_ROBOTS_BYTES,
			timeoutMs: ROBOTS_TIMEOUT_MS,
		});
		if (page?.status === HTTP_OK && !HTML_PAGE.test(page.body.slice(0, HTML_SNIFF_BYTES))) {
			robots = parseRobots(page.body);
		}
	} catch (error) {
		console.warn(`[ai-bots] robots.txt unreadable for ${origin}:`, error);
	}
	cache.set(origin, { at: now, robots });
	return robots;
}
