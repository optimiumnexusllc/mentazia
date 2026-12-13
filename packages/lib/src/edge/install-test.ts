/**
 * "Tester mon installation": calls the brand's site as a person would, then as
 * an AI crawler asking for Markdown, and says precisely what works. Every
 * request goes through safeFetch (public addresses only).
 */

import { tl } from "@workspace/i18n";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { brands } from "../db/schema";
import { brandEdgeSites, type EdgeInstallCheck, type EdgeInstallTest } from "../db/schema-edge";
import { verifiedDomain } from "../search-engines/site-ownership";
import { type FetchedPage, normalizeAuditUrl, safeFetch } from "../site-audit/safe-fetch";
import { EDGE_FEATURES } from "./interceptors";
import type { EdgeManifest } from "./manifest";
import { markdownPath } from "./paths";
import { edgeSite, manifestFor, servedMarkdown } from "./service";
import { sitePlatform } from "./state";

export const TEST_AI_USER_AGENT =
	"Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.3; +https://openai.com/gptbot";
const TEST_BROWSER_USER_AGENT =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";
const HTTP_OK = 200;
const TIMEOUT_MS = 15_000;

type Page = Pick<FetchedPage, "url" | "status" | "headers" | "body">;
type Fetcher = (url: URL, userAgent: string, accept: string) => Promise<Page | null>;

export interface InstallTestDeps {
	readonly fetchPage?: Fetcher;
	readonly now?: () => Date;
}

const defaultFetch: Fetcher = (url, userAgent, accept) => safeFetch(url, { userAgent, accept, timeoutMs: TIMEOUT_MS });

function check(label: string, ok: boolean, detail?: string): EdgeInstallCheck {
	return detail ? { label, ok, detail } : { label, ok };
}

function hasVary(page: Page): boolean {
	const vary = (page.headers.get("vary") ?? "").toLowerCase();
	return vary.includes("user-agent") && vary.includes("accept");
}

function testPath(manifest: EdgeManifest): string {
	const pages = Object.keys(manifest.md);
	return pages.includes("/") || !pages.length ? "/" : (pages[0] as string);
}

function htmlChecks(page: Page | null, manifest: EdgeManifest, path: string, edgeHeader: boolean): EdgeInstallCheck[] {
	if (!page || page.status !== HTTP_OK) return [];
	const ld = [...(manifest.ld["*"] ?? []), ...(manifest.ld[path] ?? [])].length > 0;
	return [
		...(edgeHeader
			? [
					check(
						tl("L’intercepteur Mentazia répond sur la page", "The Mentazia interceptor answers on the page"),
						page.headers.has("x-mentazia-edge"),
						page.headers.get("x-mentazia-edge") ?? undefined,
					),
				]
			: []),
		...(ld
			? [
					check(
						tl("Données structurées ajoutées à la page", "Structured data added to the page"),
						page.body.includes('data-mentazia="ld"'),
					),
				]
			: []),
		...(manifest.md[path] && edgeHeader
			? [
					check(
						tl("Lien vers la version Markdown dans la page", "Link to the Markdown version in the page"),
						page.body.includes('type="text/markdown"') || (page.headers.get("link") ?? "").includes("text/markdown"),
					),
				]
			: []),
	];
}

/** With no approved page there is no Markdown to compare: the interceptor's header proves it is there, if it sends one. */
function markdownChecks(page: Page | null, expected: string | null, edgeHeader: boolean): EdgeInstallCheck[] {
	if (expected === null) {
		if (edgeHeader) return [];
		return [
			check(
				tl("Version IA servie aux robots IA", "AI version served to AI crawlers"),
				false,
				tl(
					"Aucune page validée : validez une version IA pour la tester.",
					"No approved page: approve an AI version to test it.",
				),
			),
		];
	}
	const served = Boolean(
		page && page.status === HTTP_OK && (page.headers.get("content-type") ?? "").includes("text/markdown"),
	);
	const same = served && page?.body.trim() === expected.trim();
	return [
		check(tl("Version IA servie aux robots IA", "AI version served to AI crawlers"), served),
		check(tl("C’est bien la version validée", "It is the approved version"), same),
		check(
			tl("En-tête Vary (Accept, User-Agent)", "Vary header (Accept, User-Agent)"),
			Boolean(page && served && hasVary(page)),
		),
	];
}

function statusOf(reachable: boolean, checks: readonly EdgeInstallCheck[]): EdgeInstallTest["status"] {
	if (!reachable) return "unreachable";
	const passed = checks.filter((item) => item.ok).length;
	if (passed === checks.length) return "ok";
	return passed ? "partial" : "missing";
}

async function llmsCheck(fetchPage: Fetcher, origin: string, manifest: EdgeManifest): Promise<EdgeInstallCheck[]> {
	if (!manifest.llms) return [];
	const page = await fetchPage(new URL("/llms.txt", origin), TEST_BROWSER_USER_AGENT, "text/plain").catch(() => null);
	const ok = Boolean(page && page.status === HTTP_OK && page.body.trim());
	return [check(tl("llms.txt servi par Mentazia", "llms.txt served by Mentazia"), ok)];
}

export async function testInstallation(brandId: string, deps: InstallTestDeps = {}): Promise<EdgeInstallTest> {
	const now = (deps.now ?? (() => new Date()))();
	const fetchPage = deps.fetchPage ?? defaultFetch;
	const site = await edgeSite(brandId);
	const [brand] = await db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!site || !brand) throw new Error("no-site");
	const domain = await verifiedDomain(brandId);
	const origin = normalizeAuditUrl(domain ? `https://${domain}` : brand.website).origin;
	const manifest = await manifestFor(site);
	const path = testPath(manifest);
	const platform = sitePlatform(site);
	const edgeHeader = !platform || EDGE_FEATURES[platform].jsonld;
	const url = new URL(path, origin);
	const html = await fetchPage(url, TEST_BROWSER_USER_AGENT, "text/html,application/xhtml+xml").catch(() => null);
	const expected = manifest.md[path] ? ((await servedMarkdown(site, path))?.markdown ?? null) : null;
	const markdown = await fetchPage(url, TEST_AI_USER_AGENT, "text/markdown, text/html;q=0.5").catch(() => null);
	const checks = [
		check(tl("Le site répond", "The site answers"), html?.status === HTTP_OK, html ? String(html.status) : undefined),
		...(manifest.enabled ? [] : [check(tl("Edge activé pour cette marque", "Edge turned on for this brand"), false)]),
		...htmlChecks(html, manifest, path, edgeHeader),
		...markdownChecks(markdown, expected, edgeHeader),
		...(expected !== null
			? [
					check(
						tl(`Adresse ${markdownPath(path)} accessible`, `${markdownPath(path)} address reachable`),
						await fetchPage(new URL(markdownPath(path), origin), TEST_BROWSER_USER_AGENT, "text/markdown")
							.then((page) => page?.status === HTTP_OK)
							.catch(() => false),
					),
				]
			: []),
		...(await llmsCheck(fetchPage, origin, manifest)),
	];
	const result: EdgeInstallTest = {
		url: url.toString(),
		status: statusOf(html?.status === HTTP_OK, checks),
		checks,
		checkedAt: now.toISOString(),
	};
	await db.update(brandEdgeSites).set({ lastTest: result, lastTestAt: now }).where(eq(brandEdgeSites.brandId, brandId));
	return result;
}
