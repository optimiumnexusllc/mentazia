import { describe, expect, it } from "vitest";
import { validateAsset } from "../apply/validate";
import { HtmlTooComplexError } from "../site-audit/html-guard";
import { acceptsMarkdown, isMarkdownAgent, markdownAgentTokens } from "./agents";
import { composePage } from "./compose";
import { extractMain, extractPage } from "./extract";
import { ALL_PAGES, buildManifest, faqSection, jsonLdTag } from "./manifest";
import { markdownPath, normalizePath, pageOfMarkdownPath, staticFileName } from "./paths";
import { edgeChangeLines } from "./preview";
import { edgeTokenHint, generateEdgeToken, hashEdgeToken, looksLikeEdgeToken, tokenFromHeaders } from "./token";

const SITE = "https://www.acme.example";
const UPDATED = new Date("2026-11-02T10:00:00Z");
const SHA256_HEX = 64;
const ETAG_CHARS = 24;
const MOVED = 301;
const HINT_HIDDEN_FROM = 8;
const HINT_HIDDEN_TO = -4;
const MIN_WORDS = 40;
const HOSTILE_LEVELS = 1_000;
const FAST_MS = 1_000;

const ARTICLE = `<!doctype html><html lang="fr"><head><title>Tarifs | Acme</title>
<meta name="description" content="Nos offres"></head><body>
<header><nav><a href="/">Accueil</a><a href="/blog">Blog</a></nav></header>
<main><article>
<h1>Nos tarifs</h1>
<p>Acme propose trois offres pour les <strong>PME</strong> d’Afrique de l’Ouest, avec un accompagnement en français et une facturation en francs CFA.
Chaque offre inclut l’hébergement, la maintenance et un interlocuteur dédié.</p>
<h2>Offres</h2>
<ul><li>Essentiel : 15 000 FCFA par mois</li><li>Pro : 45 000 FCFA par mois<ul><li>Support prioritaire</li></ul></li></ul>
<p>Voir les <a href="/conditions">conditions générales</a> ou <a href="javascript:alert(1)">ceci</a>.</p>
<table><tr><th>Offre</th><th>Prix</th></tr><tr><td>Essentiel</td><td>15 000</td></tr></table>
<script>window.tracking = 1</script>
<section data-mentazia="faq"><h2>FAQ</h2><p>Injecté par Mentazia</p></section>
</article></main>
<footer>© Acme</footer></body></html>`;

describe("paths", () => {
	it("normalizes trailing slashes and maps pages to their public .md address and back", () => {
		expect(normalizePath("/tarifs/")).toBe("/tarifs");
		expect(normalizePath("/")).toBe("/");
		expect(markdownPath("/")).toBe("/index.md");
		expect(markdownPath("/blog/post/")).toBe("/blog/post.md");
		expect(pageOfMarkdownPath("/index.md")).toBe("/");
		expect(pageOfMarkdownPath("/blog/post.md")).toBe("/blog/post");
		expect(pageOfMarkdownPath("/blog/post")).toBeNull();
	});

	it("writes static files only for safe paths", () => {
		expect(staticFileName("/")).toBe("index.md");
		expect(staticFileName("/blog/2026_post-v2")).toBe("blog/2026_post-v2.md");
		expect(staticFileName("/a/../b")).toBeNull();
		expect(staticFileName("/caf%C3%A9")).toBeNull();
	});
});

describe("who gets Markdown", () => {
	it("AI crawlers and assistants do; search engines and AI browsers acting for a person do not", () => {
		expect(isMarkdownAgent("Mozilla/5.0 (compatible; GPTBot/1.3)")).toBe(true);
		expect(isMarkdownAgent("Mozilla/5.0 (compatible; ClaudeBot/1.0)")).toBe(true);
		expect(isMarkdownAgent("Mozilla/5.0 (compatible; PerplexityBot/1.0)")).toBe(true);
		expect(isMarkdownAgent("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(false);
		expect(isMarkdownAgent("Mozilla/5.0 (compatible; bingbot/2.0)")).toBe(false);
		expect(isMarkdownAgent("Mozilla/5.0 Chrome/141 Google-Agent")).toBe(false);
		expect(markdownAgentTokens()).not.toContain("googlebot");
	});

	it("honors Accept: text/markdown unless its weight is zero", () => {
		expect(acceptsMarkdown("text/markdown")).toBe(true);
		expect(acceptsMarkdown("text/html, text/markdown;q=0.9")).toBe(true);
		expect(acceptsMarkdown("text/markdown;q=0, text/html")).toBe(false);
		expect(acceptsMarkdown("text/html,*/*")).toBe(false);
		expect(acceptsMarkdown(null)).toBe(false);
	});
});

describe("site token", () => {
	it("is random, recognizable, hashed for lookup and only read from the expected headers", () => {
		const token = generateEdgeToken();
		expect(looksLikeEdgeToken(token)).toBe(true);
		expect(generateEdgeToken()).not.toBe(token);
		expect(hashEdgeToken(token)).toHaveLength(SHA256_HEX);
		expect(edgeTokenHint(token)).not.toContain(token.slice(HINT_HIDDEN_FROM, HINT_HIDDEN_TO));
		expect(tokenFromHeaders(new Headers({ authorization: `Bearer ${token}` }))).toBe(token);
		expect(tokenFromHeaders(new Headers({ "x-mentazia-edge-token": token }))).toBe(token);
		expect(tokenFromHeaders(new Headers({ authorization: "Bearer mze_short" }))).toBeNull();
		expect(tokenFromHeaders(new Headers({ authorization: `Bearer ${token}'--` }))).toBeNull();
	});
});

describe("page extraction", () => {
	const page = extractPage(ARTICLE, `${SITE}/tarifs`);

	it("keeps what the page says as Markdown: headings, lists, tables, absolute links", () => {
		expect(page.title).toBe("Tarifs | Acme");
		expect(page.description).toBe("Nos offres");
		expect(page.lang).toBe("fr");
		expect(page.markdown).toContain("# Nos tarifs");
		expect(page.markdown).toContain("## Offres");
		expect(page.markdown).toContain("**PME**");
		expect(page.markdown).toContain("- Essentiel : 15 000 FCFA par mois");
		expect(page.markdown).toContain("  - Support prioritaire");
		expect(page.markdown).toContain(`[conditions générales](${SITE}/conditions)`);
		expect(page.markdown).toContain("| Offre | Prix |");
	});

	it("drops scripts, navigation, unsafe links and what Mentazia Edge injected", () => {
		expect(page.markdown).not.toContain("tracking");
		expect(page.markdown).not.toContain("javascript:");
		expect(page.markdown).not.toContain("Injecté par Mentazia");
		expect(page.markdown).not.toContain("© Acme");
		expect(page.words).toBeGreaterThan(MIN_WORDS);
	});

	it("gives the same fingerprint for the same text", () => {
		expect(extractPage(ARTICLE, `${SITE}/tarifs`).sourceHash).toBe(page.sourceHash);
	});

	it("refuses a deeply nested page in milliseconds instead of parsing it", () => {
		const hostile = `<html><body>${"<div>".repeat(HOSTILE_LEVELS)}texte${"</div>".repeat(HOSTILE_LEVELS)}</body></html>`;
		const start = performance.now();
		expect(() => extractPage(hostile, `${SITE}/piege`)).toThrow(HtmlTooComplexError);
		expect(() => extractMain(hostile, `${SITE}/piege`)).toThrow(HtmlTooComplexError);
		expect(performance.now() - start).toBeLessThan(FAST_MS);
	});
});

describe("composing the AI version", () => {
	const base = {
		url: `${SITE}/tarifs`,
		title: "Tarifs",
		description: "Nos offres",
		lang: "fr",
		body: "Texte de la page.",
		brandName: "Acme",
		facts: [
			{ label: "Siège", value: "Dakar", importance: "high" },
			{ label: "Fondée", value: "2019", importance: "medium" },
		],
		faq: [{ question: "Livrez-vous à Abidjan ?", answer: "Oui, sous 48 h." }],
		updatedAt: UPDATED,
		isHome: false,
	};

	it("frames the page's text with its source, the approved FAQ and the official facts, nothing else", () => {
		const page = composePage(base);
		expect(page.markdown.startsWith("# Tarifs\n\n> Nos offres\n\nSource: https://www.acme.example/tarifs")).toBe(true);
		expect(page.markdown).toContain("Mis à jour le 2026-11-02");
		expect(page.markdown).toContain("Texte de la page.");
		expect(page.markdown).toContain("## Questions fréquentes\n\n### Livrez-vous à Abidjan ?\n\nOui, sous 48 h.");
		expect(page.markdown).toContain("- **Siège**: Dakar");
		expect(page.markdown).not.toContain("Fondée");
		expect(page).toMatchObject({ facts: 1, faqs: 1 });
	});

	it("puts every fact on the home page and writes English headings for an English page", () => {
		const home = composePage({ ...base, isHome: true, lang: "en" });
		expect(home.markdown).toContain("## Official Information: Acme");
		expect(home.markdown).toContain("- **Fondée**: 2019");
		expect(home.markdown).toContain("Frequently Asked Questions");
	});

	it("is stable: same inputs, same fingerprint", () => {
		expect(composePage(base).contentHash).toBe(composePage({ ...base }).contentHash);
		expect(composePage({ ...base, body: "Autre texte." }).contentHash).not.toBe(composePage(base).contentHash);
	});
});

describe("the manifest", () => {
	const assets = [
		{
			id: "a1",
			kind: "jsonld",
			payload: { scope: "page", url: `${SITE}/tarifs/`, json: { "@type": "Product", name: "Pro" } },
		},
		{ id: "a2", kind: "jsonld", payload: { scope: "site", json: { "@type": "Organization", name: "Acme" } } },
		{ id: "a3", kind: "jsonld", payload: { scope: "site", json: { "@type": "Thing", name: "</script><script>x" } } },
		{ id: "a4", kind: "jsonld", payload: { scope: "page", url: "https://evil.example/", json: { "@type": "Thing" } } },
		{ id: "a5", kind: "redirect", payload: { from: "/old/", to: "https://www.acme.example/new", status: MOVED } },
		{ id: "a6", kind: "page-update", payload: { url: `${SITE}/a`, appendMarkdown: "## Texte" } },
		{ id: "a7", kind: "robots-rules", payload: { allow: ["GPTBot"], disallow: ["CCBot"] } },
	];
	const manifest = buildManifest({
		enabled: true,
		markdownEnabled: true,
		domain: "acme.example",
		pages: [{ path: "/tarifs/", contentHash: "f".repeat(SHA256_HEX) }],
		assets,
	});

	it("carries only validated elements: off-domain, script-breaking JSON-LD and text changes are left out", () => {
		expect(manifest.ld["/tarifs"]).toEqual([{ "@context": "https://schema.org", "@type": "Product", name: "Pro" }]);
		expect(manifest.ld[ALL_PAGES]).toHaveLength(1);
		expect(JSON.stringify(manifest)).not.toContain("</script>");
		expect(JSON.stringify(manifest)).not.toContain("evil.example");
		expect(manifest.title["/a"]).toBeUndefined();
		expect(manifest.redirects["/old"]).toEqual(["/new", MOVED]);
		expect(manifest.robots).toEqual([
			["GPTBot", "allow"],
			["CCBot", "disallow"],
		]);
		expect(manifest.md["/tarifs"]).toHaveLength(ETAG_CHARS);
	});

	it("is empty and disabled when Edge is off or the domain is not verified", () => {
		const off = buildManifest({ enabled: false, markdownEnabled: true, domain: "acme.example", pages: [], assets });
		expect(off).toMatchObject({ enabled: false, md: {}, ld: {} });
		const unverified = buildManifest({ enabled: true, markdownEnabled: true, domain: null, pages: [], assets });
		expect(unverified.enabled).toBe(false);
		const noMarkdown = buildManifest({
			enabled: true,
			markdownEnabled: false,
			domain: "acme.example",
			pages: [{ path: "/", contentHash: "a".repeat(SHA256_HEX) }],
			assets: [],
		});
		expect(noMarkdown.md).toEqual({});
	});

	it("changes its ETag when its content changes", () => {
		const other = buildManifest({ enabled: true, markdownEnabled: true, domain: "acme.example", pages: [], assets });
		expect(other.etag).not.toBe(manifest.etag);
	});

	it("escapes the FAQ shown to visitors and its JSON-LD", () => {
		const html = faqSection("FAQ <b>", [{ question: "<img src=x onerror=alert(1)>?", answer: "a\n\nb</script>" }]);
		expect(html).not.toContain("<img");
		expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;?");
		expect(html).toContain("<p>a</p><p>b&lt;/script&gt;</p>");
		expect(html).not.toContain("b</script>");
		expect(jsonLdTag({ name: " </script>" })).toContain("\\u2028\\u003c/script\\u003e");
	});
});

describe("the apply preview for Edge", () => {
	it("says what the interceptor will add", () => {
		const asset = validateAsset("robots-rules", { allow: ["GPTBot"], disallow: [] }, "acme.example");
		const [line] = edgeChangeLines(asset);
		expect(line?.after).toBe("User-agent: GPTBot\nAllow: /");
	});
});
