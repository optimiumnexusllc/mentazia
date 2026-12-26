import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { siteFaviconRedirect } from "@/lib/site-routing";
import { TtlCache } from "../lru";
import { cardTextFromHtml, ogImageResponse, ogPageOf, type Png } from "../og-image";
import { parseInline } from "../resources/markdown";
import { isKnownSitePage } from "../site-pages";
import {
	PRIVATE_META,
	STATIC_META,
	servePublicPage,
	staticPagePolicy,
	staticPagesEnabled,
	withSiteScript,
} from "../static-html";

const OK = 200;
const NOT_FOUND = 404;
const DAY_MS = 86_400_000;
const MISS_MS = 60_000;
const SITE = { servesSite: true, staticPages: true };
// An inline script without attributes, capturing its code: matches "<script>a()</script>", not '<script type="module" src="/a.js"></script>'.
// https://regex101.com/?flavor=javascript&regex=%3Cscript%3E%28%5B%5Cs%5CS%5D%2A%3F%29%3C%5C%2Fscript%3E&flags=g&testString=%3Cscript%3Ea%28%29%3C%2Fscript%3E%0A%3Cscript%20type%3D%22module%22%20src%3D%22%2Fa.js%22%3E%3C%2Fscript%3E
const INLINE_SCRIPT = /<script>([\s\S]*?)<\/script>/g;

// As TanStack renders them: every head tag carries the request's CSP nonce.
const STATIC_TAG = `<meta name="${STATIC_META.name}" content="${STATIC_META.content}" nonce="abc"/>`;
const PRIVATE_TAG = `<meta name="${PRIVATE_META.name}" content="${PRIVATE_META.content}" nonce="abc"/>`;

const PNG: Png = new Uint8Array(new TextEncoder().encode("PNG"));
const CACHED = 10;
const pageHtml = (title: string, description: string, extraHead = "") =>
	`<!DOCTYPE html><html lang="fr"><head><title>${title}</title><meta name="description" content="${description}"/><meta property="og:title" content="${title}"/><meta property="og:description" content="${description}"/>${extraHead}</head><body><main><h1>T</h1></main><script type="module" src="/assets/main.js"></script></body></html>`;
const htmlResponse = (html: string, status = OK, headers: Record<string, string> = {}) =>
	new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });

function recorder() {
	const drawn: Array<{ page: string; title: string; description: string }> = [];
	const render = async (page: string, text: { title: string; description: string }) => {
		drawn.push({ page, ...text });
		return PNG;
	};
	return { drawn, render, cache: new TtlCache<Png | null>({ max: CACHED, ttlMs: DAY_MS }) };
}

describe("share images", () => {
	it("name only a known page: no text in the address, nothing for unknown pages", () => {
		expect(ogPageOf("/og/index.png")).toBe("/");
		expect(ogPageOf("/og/en/pricing.png")).toBe("/en/pricing");
		expect(ogPageOf("/og/secteurs/banques.png")).toBe("/secteurs/banques");
		expect(ogPageOf("/og/en/anything-at-all.png")).toBeNull();
		expect(ogPageOf("/og/secteurs/nope.png")).toBeNull();
		expect(ogPageOf("/og/app/secret.png")).toBeNull();
		expect(ogPageOf("/og/tarifs.jpg")).toBeNull();
	});

	it("draw the page's own title and description, whatever the query string says", async () => {
		const { drawn, render, cache } = recorder();
		const fetchPage = async () => htmlResponse(pageHtml("Tarifs · Mentazia", "Des offres &amp; des prix clairs."));
		const request = new Request("https://www.mentazia.com/og/tarifs.png?title=Arnaque&description=Payez%20ici");
		const response = await ogImageResponse(request, ogPageOf("/og/tarifs.png"), fetchPage, { render, cache });
		expect(response.status).toBe(OK);
		expect(response.headers.get("content-type")).toBe("image/png");
		expect(drawn).toEqual([{ page: "/tarifs", title: "Tarifs", description: "Des offres & des prix clairs." }]);
	});

	it("are cached for a day, not forever, and drawn once per page", async () => {
		const { drawn, render, cache } = recorder();
		let renders = 0;
		const fetchPage = async () => {
			renders++;
			return htmlResponse(pageHtml("Tarifs · Mentazia", "Des offres claires."));
		};
		const draw = (query: string) =>
			ogImageResponse(new Request(`https://www.mentazia.com/og/tarifs.png${query}`), "/tarifs", fetchPage, {
				render,
				cache,
			});
		const responses = await Promise.all(["", "?v=2", "?a=1", "?b=2"].map(draw));
		expect(responses.map((response) => response.headers.get("cache-control"))).toEqual(
			responses.map(() => "public, max-age=86400"),
		);
		expect(renders).toBe(1);
		expect(drawn).toHaveLength(1);
	});

	it("are a 404 for a page that does not render, or an address that is not a page", async () => {
		const { drawn, render, cache } = recorder();
		const missing = async () => htmlResponse("<html></html>", NOT_FOUND);
		const request = new Request("https://www.mentazia.com/og/etudes-de-cas/retiree.png");
		expect((await ogImageResponse(request, "/etudes-de-cas/retiree", missing, { render, cache })).status).toBe(
			NOT_FOUND,
		);
		expect((await ogImageResponse(request, null, missing, { render, cache })).status).toBe(NOT_FOUND);
		expect(drawn).toEqual([]);
	});

	it("appear as soon as a page starts to exist, such as a case study just published", async () => {
		const { drawn, render, cache } = recorder();
		let published = false;
		const page = async () =>
			published ? htmlResponse(pageHtml("Étude de cas", "Résultats")) : htmlResponse("<html></html>", NOT_FOUND);
		const request = new Request("https://www.mentazia.com/og/etudes-de-cas/acme-banque.png");
		let now = 0;
		const misses = new TtlCache<true>({ max: CACHED, ttlMs: MISS_MS, now: () => now });
		const draw = () => ogImageResponse(request, "/etudes-de-cas/acme-banque", page, { render, cache, misses });
		expect((await draw()).status).toBe(NOT_FOUND);
		published = true;
		expect((await draw()).status).toBe(NOT_FOUND);
		now += MISS_MS;
		expect((await draw()).status).toBe(OK);
		expect(drawn).toHaveLength(1);
	});

	it("read the share text a page declares, decoding its entities", () => {
		expect(cardTextFromHtml(pageHtml("Prix d&#x27;Acme · Mentazia", "Une &quot;offre&quot;"))).toEqual({
			title: "Prix d'Acme",
			description: 'Une "offre"',
		});
		expect(cardTextFromHtml("<html><head></head></html>")).toBeNull();
	});
});

describe("pages of the public site as served", () => {
	const request = (path: string, init: RequestInit = {}) => new Request(`https://www.mentazia.com${path}`, init);

	it("lose the React runtime, gain the site script and a short public cache when static", async () => {
		const response = await servePublicPage(
			request("/tarifs"),
			htmlResponse(pageHtml("Tarifs", "Prix", STATIC_TAG)),
			SITE,
		);
		const html = await response.text();
		expect(html).not.toContain('type="module"');
		expect(html).not.toContain(STATIC_TAG);
		expect(html).toContain("data-currency-pick");
		expect(response.headers.get("cache-control")).toBe("public, max-age=300, stale-while-revalidate=600");
		expect(response.headers.get("link")).toContain("/tarifs.md");
	});

	it("are never cached for others when they set a cookie or show a visitor's own result", async () => {
		const withCookie = await servePublicPage(
			request("/tarifs"),
			htmlResponse(pageHtml("Tarifs", "Prix", STATIC_TAG), OK, { "set-cookie": "a=1; Path=/" }),
			SITE,
		);
		expect(withCookie.headers.get("cache-control")).toBe("private, no-store");
		const result = await servePublicPage(
			request("/audit?r=abc"),
			htmlResponse(pageHtml("Audit", "Résultat", `${STATIC_TAG}${PRIVATE_TAG}`)),
			SITE,
		);
		expect(result.headers.get("cache-control")).toBe("private, no-store");
		expect(await result.text()).not.toContain(PRIVATE_TAG);
	});

	it("leave the app, unknown pages and other hosts streaming and untouched", async () => {
		const app = htmlResponse(pageHtml("App", "x", STATIC_TAG));
		expect(await servePublicPage(request("/app/org/x"), app, SITE)).toBe(app);
		const unknown = htmlResponse(pageHtml("x", "y", STATIC_TAG));
		expect(await servePublicPage(request("/secteurs/nope"), unknown, SITE)).toBe(unknown);
		const appHost = htmlResponse(pageHtml("x", "y", STATIC_TAG));
		expect(await servePublicPage(request("/tarifs"), appHost, { ...SITE, servesSite: false })).toBe(appHost);
	});

	it("serve a refused form's answer like its page, keeping its status, never cached for others", async () => {
		const UNPROCESSABLE = 422;
		const answer = await servePublicPage(
			request("/audit", { method: "POST" }),
			htmlResponse(pageHtml("Audit", "x", `${STATIC_TAG}${PRIVATE_TAG}`), UNPROCESSABLE),
			SITE,
		);
		expect(answer.status).toBe(UNPROCESSABLE);
		expect(answer.headers.get("cache-control")).toBe("private, no-store");
		expect(await answer.text()).not.toContain('type="module"');
		const notHtml = new Response("Forbidden", { status: 403 });
		expect(await servePublicPage(request("/audit", { method: "POST" }), notHtml, SITE)).toBe(notHtml);
	});

	it("allow no inline script on a page sent without React but the site script, by its hash", async () => {
		const policy =
			"default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'";
		const strict = staticPagePolicy(policy);
		const page = await servePublicPage(request("/tarifs"), htmlResponse(pageHtml("Tarifs", "Prix", STATIC_TAG)), {
			...SITE,
			staticPolicy: strict,
		});
		const scriptSrc = (page.headers.get("content-security-policy") ?? "")
			.split("; ")
			.find((d) => d.startsWith("script-src"));
		expect(scriptSrc).not.toContain("'unsafe-inline'");
		expect(scriptSrc).toContain("https://challenges.cloudflare.com");
		expect(strict).toContain("style-src 'self' 'unsafe-inline'");
		const inline = [...(await page.text()).matchAll(INLINE_SCRIPT)].map((match) => match[1] ?? "");
		expect(inline).toHaveLength(1);
		const hash = `'sha256-${createHash("sha256")
			.update(inline[0] ?? "")
			.digest("base64")}'`;
		expect(scriptSrc).toContain(hash);
		const hydrated = await servePublicPage(request("/tarifs"), htmlResponse(pageHtml("Tarifs", "Prix")), {
			...SITE,
			staticPolicy: strict,
		});
		expect(hydrated.headers.get("content-security-policy")).toBeNull();
	});

	it("keep React when analytics, the chat or demo ad tags need it", () => {
		const base = { dev: false, deploymentMode: "cloud", adTagsConfigured: false };
		expect(staticPagesEnabled(base)).toBe(true);
		expect(staticPagesEnabled({ ...base, dev: true })).toBe(false);
		expect(staticPagesEnabled({ ...base, posthogKey: "phc_x" })).toBe(false);
		expect(staticPagesEnabled({ ...base, posthogKey: "phc_x", telemetryDisabled: true })).toBe(true);
		expect(staticPagesEnabled({ ...base, crispWebsiteId: "x" }), "Crisp waits for the app's support button").toBe(true);
		expect(staticPagesEnabled({ ...base, deploymentMode: "demo", crispWebsiteId: "x" })).toBe(false);
		expect(staticPagesEnabled({ ...base, deploymentMode: "demo", adTagsConfigured: true })).toBe(false);
		expect(staticPagesEnabled({ ...base, adTagsConfigured: true })).toBe(true);
	});

	it("carry the site script once", () => {
		const once = withSiteScript("<html><body><p>x</p></body></html>");
		expect(withSiteScript(once)).toBe(once);
		expect(once.indexOf("<script>")).toBeLessThan(once.indexOf("</body>"));
	});
});

describe("the site's favicon", () => {
	it("is found at /favicon.ico on the site's host, for clients that never read the icon links", () => {
		const MOVED = 301;
		const hosts = { site: new URL("https://www.mentazia.com"), app: new URL("https://app.mentazia.com") };
		const at = (url: string) => new Request(url);
		const response = siteFaviconRedirect(at("https://www.mentazia.com/favicon.ico"), hosts);
		expect(response?.status).toBe(MOVED);
		expect(response?.headers.get("location")).toBe("/icons/favicon.ico");
		expect(siteFaviconRedirect(at("https://app.mentazia.com/favicon.ico"), hosts)).toBeNull();
		expect(
			siteFaviconRedirect(at("https://brand.example/favicon.ico"), null),
			"whitelabel apps keep their own answer",
		).toBeNull();
		expect(siteFaviconRedirect(at("https://www.mentazia.com/tarifs"), hosts)).toBeNull();
	});
});

describe("known pages of the site", () => {
	it("are the sitemap's pages and well-formed case study addresses", () => {
		expect(isKnownSitePage("/")).toBe(true);
		expect(isKnownSitePage("/en/glossary/geo")).toBe(true);
		expect(isKnownSitePage("/tarifs/")).toBe(true);
		expect(isKnownSitePage("/etudes-de-cas/acme-banque")).toBe(true);
		expect(isKnownSitePage("/etudes-de-cas/../app")).toBe(false);
		expect(isKnownSitePage("/en/whatever")).toBe(false);
		expect(isKnownSitePage("/app")).toBe(false);
	});
});

describe("links in articles", () => {
	it("keep http(s), mailto and same-site links, and turn any other into plain text", () => {
		expect(parseInline("[guide](/geo) et [site](https://example.com)")).toEqual([
			{ kind: "link", text: "guide", href: "/geo" },
			{ kind: "text", text: " et " },
			{ kind: "link", text: "site", href: "https://example.com" },
		]);
		expect(parseInline("[clic](javascript:alert(1))")[0]).toMatchObject({ kind: "text" });
		expect(parseInline("[x](//evil.example/y)")[0]).toMatchObject({ kind: "text" });
	});
});
