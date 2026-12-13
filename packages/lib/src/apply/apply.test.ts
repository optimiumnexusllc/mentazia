import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ApplyError } from "./errors";
import { hostedSupports, hostedWrite, schemaScript } from "./hosted";
import { manualGuide } from "./manual";
import { newPairingSecret, PAIRING_PREFIX, requestCanonical, signRequest, verifyResponse } from "./signature";
import { AssetValidationError, isContentChange, LIMITS, payloadHash, sitePath, validateAsset } from "./validate";
import { hasJsonLd, pageJsonLd, verifyAsset } from "./verify";
import { wordPressPayload, wordPressSupports } from "./wordpress";

const DOMAIN = "acme.example";
const SITE = "https://www.acme.example";
const NOW = Date.parse("2026-12-13T12:00:00Z");
const NOW_SECONDS = String(Math.floor(NOW / Number("1e3")));
const OVERSIZED_LLMS = "x".repeat(LIMITS.llmsTxt + 1);
const MIN_SECRET_CHARS = 43;
const ONE = 1;
const TWO = 2;
const THREE = 3;
const HTTP_OK = 200;
const HTTP_GONE = 410;

const faq = {
	url: `${SITE}/tarifs`,
	heading: "Questions fréquentes",
	items: [{ question: "Livrez-vous à Abidjan ?", answer: "Oui, en 48 heures <b>partout</b>." }],
};

describe("validation", () => {
	it("accepts a contract-valid asset and adds the schema.org context", () => {
		const asset = validateAsset("jsonld", { scope: "site", json: { "@type": "Organization", name: "Acme" } }, DOMAIN);
		expect(asset.kind).toBe("jsonld");
		expect(asset.payload).toMatchObject({ json: { "@context": "https://schema.org", "@type": "Organization" } });
	});

	it.each([
		{ kind: "nope", payload: {}, code: "unknown-kind" },
		{ kind: "faq", payload: { items: [] }, code: "invalid" },
		{ kind: "meta", payload: { url: "https://evil.example/x", title: "x" }, code: "off-domain" },
		{ kind: "jsonld", payload: { scope: "page", json: { "@type": "Thing" } }, code: "invalid" },
		{ kind: "jsonld", payload: { scope: "site", json: { name: "no type" } }, code: "bad-jsonld" },
		{
			kind: "jsonld",
			payload: { scope: "site", json: { "@context": "https://evil.test", "@type": "Thing" } },
			code: "bad-jsonld",
		},
		{ kind: "robots-rules", payload: { allow: ["GPTBot\nDisallow: /"] }, code: "bad-agent" },
		{ kind: "redirect", payload: { from: "/old", to: "https://evil.example/" }, code: "off-domain" },
		{ kind: "redirect", payload: { from: "/", to: "/new" }, code: "bad-redirect" },
		{ kind: "file", payload: { filename: "../x.sh", mimeType: "text/plain", content: "x" }, code: "invalid" },
		{ kind: "page-update", payload: { url: `${SITE}/a`, notes: "Ajouter une FAQ" }, code: "invalid" },
		{
			kind: "jsonld",
			payload: { scope: "site", json: { "@type": "Thing", description: "x</script><script>alert(1)</script>" } },
			code: "unsafe-text",
		},
		{ kind: "jsonld", payload: { scope: "site", json: { "@type": "Thing", "a>b": "x" } }, code: "unsafe-text" },
		{
			kind: "local-business",
			payload: { json: { "@type": "LocalBusiness", address: { streetAddress: ["Rue\u2028 1"] } } },
			code: "unsafe-text",
		},
		{
			kind: "page",
			payload: { title: "Guide", slug: "guide", markdown: "x", jsonld: [{ "@type": "Article", headline: "a\u2029" }] },
			code: "unsafe-text",
		},
		{ kind: "llms-txt", payload: { content: OVERSIZED_LLMS }, code: "too-large" },
	])("refuses $kind ($code)", ({ kind, payload, code }) => {
		expect(() => validateAsset(kind, payload, DOMAIN)).toThrow(AssetValidationError);
		try {
			validateAsset(kind, payload, DOMAIN);
		} catch (error) {
			expect((error as AssetValidationError).code).toBe(code);
		}
	});

	it("turns same-site redirect URLs into paths", () => {
		expect(sitePath(`${SITE}/ancien?x=1`, DOMAIN)).toBe("/ancien?x=1");
		expect(sitePath("https://blog.acme.example/a", DOMAIN)).toBe("/a");
	});

	it("keeps an HTML file for the manual guide only, never served from Mentazia", () => {
		const html = validateAsset(
			"file",
			{ filename: "open-graph.html", mimeType: "text/html", content: '<meta property="og:title" content="Acme">' },
			DOMAIN,
		);
		expect(hostedSupports(html)).toBe(false);
		expect(() => hostedWrite(html, "a1")).toThrow(ApplyError);
		expect(manualGuide(html, "tok").blocks[0]).toMatchObject({
			language: "html",
			content: expect.stringContaining("og:title"),
		});
		expect(
			hostedSupports(validateAsset("file", { filename: "kit.md", mimeType: "text/markdown", content: "x" }, DOMAIN)),
		).toBe(true);
	});

	it("tells content changes from technical ones", () => {
		expect(isContentChange(validateAsset("faq", faq, DOMAIN))).toBe(true);
		expect(isContentChange(validateAsset("meta", { url: `${SITE}/`, title: "Acme" }, DOMAIN))).toBe(false);
		expect(isContentChange(validateAsset("page-update", { url: `${SITE}/`, appendMarkdown: "## Plus" }, DOMAIN))).toBe(
			true,
		);
	});

	it("hashes the same payload the same way whatever the key order", () => {
		expect(payloadHash("meta", { a: ONE, b: { c: TWO, d: THREE } })).toBe(
			payloadHash("meta", { b: { d: THREE, c: TWO }, a: ONE }),
		);
		expect(payloadHash("meta", { a: ONE })).not.toBe(payloadHash("meta", { a: TWO }));
	});
});

describe("signature", () => {
	it("signs the timestamp, nonce, method, route and body hash, as the extension checks it", () => {
		const headers = signRequest("s3cret", "POST", "/mentazia-geo/v1/apply", '{"a":1}', NOW, "n1");
		const sha = createHash("sha256").update('{"a":1}').digest("hex");
		const expected = createHmac("sha256", "s3cret")
			.update(`v1\n${NOW_SECONDS}\nn1\nPOST\n/mentazia-geo/v1/apply\n${sha}`)
			.digest("hex");
		expect(headers).toEqual({
			"x-mentazia-timestamp": NOW_SECONDS,
			"x-mentazia-nonce": "n1",
			"x-mentazia-signature": expected,
		});
		expect(requestCanonical(NOW_SECONDS, "n1", "post", "/r", "")).toContain("\nPOST\n/r\n");
	});

	it("accepts only an answer signed with the secret for this nonce", () => {
		const body = '{"ok":true}';
		const sha = createHash("sha256").update(body).digest("hex");
		const good = createHmac("sha256", "s3cret").update(`v1-response\nn1\n${sha}`).digest("hex");
		expect(verifyResponse("s3cret", "n1", body, good)).toBe(true);
		expect(verifyResponse("s3cret", "n2", body, good)).toBe(false);
		expect(verifyResponse("other", "n1", body, good)).toBe(false);
		expect(verifyResponse("s3cret", "n1", '{"ok":false}', good)).toBe(false);
		expect(verifyResponse("s3cret", "n1", body, null)).toBe(false);
	});

	it("makes a fresh, long pairing code each time", () => {
		const first = newPairingSecret();
		expect(first.code).toBe(`${PAIRING_PREFIX}${first.secret}`);
		expect(first.secret.length).toBeGreaterThanOrEqual(MIN_SECRET_CHARS);
		expect(newPairingSecret().secret).not.toBe(first.secret);
	});
});

describe("what is sent and what is shown", () => {
	it("sends page Markdown as escaped HTML", () => {
		const page = validateAsset(
			"page",
			{ title: "Guide", slug: "guide", markdown: "# Titre\n\n<script>alert(1)</script>" },
			DOMAIN,
		);
		const wire = wordPressPayload(page);
		expect(wire.html).toContain("&lt;script&gt;");
		expect(wire.html).not.toContain("<script>");
		expect(wire.post_type).toBe("page");
		expect(wordPressSupports("file")).toBe(false);
	});

	it("gives static blocks to paste, and escapes them", () => {
		const guide = manualGuide(validateAsset("faq", faq, DOMAIN), "tok");
		expect(guide.placement).toBe("content");
		expect(guide.blocks[0]?.content).toContain("&lt;b&gt;partout&lt;/b&gt;");
		expect(guide.blocks[1]?.content).toContain('"@type":"FAQPage"');
		expect(Object.keys(guide.steps)).toEqual(["wix", "shopify", "webflow", "squarespace", "custom"]);
	});

	it("proposes a 301 to the hosted llms.txt for each kind of server", () => {
		const guide = manualGuide(validateAsset("llms-txt", { content: "# Acme" }, DOMAIN), "tok");
		const apache = guide.blocks.find((block) => block.language === "apache");
		expect(apache?.content.startsWith("Redirect 301 /llms.txt ")).toBe(true);
		expect(apache?.content.endsWith("/api/hosted/tok/llms.txt")).toBe(true);
		expect(guide.caveat).toBeTruthy();
	});

	it("builds a hosted script that cannot break out of its data", () => {
		const script = schemaScript([{ path: null, json: { name: "</script><script>alert(1)</script>\u2028" } }]);
		expect(script).not.toContain("</script>");
		expect(script).not.toContain("\u2028");
		expect(script).toContain("\\u003c/script>");
	});
});

describe("verification", () => {
	const html = `<html><head><title>Tarifs | Acme</title>
		<meta name="description" content="Nos prix &amp; offres">
		<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme"}]}</script>
		<script type="application/ld+json">{broken</script>
		</head><body><h3>Livrez-vous à Abidjan&nbsp;?</h3></body></html>`;

	it("finds JSON-LD nodes inside a @graph and ignores broken blocks", () => {
		expect(pageJsonLd(html).map((node) => node["@type"])).toContain("Organization");
		expect(hasJsonLd(html, { "@type": "Organization", name: "ACME" })).toBe(true);
		expect(hasJsonLd(html, { "@type": "Organization", name: "Other" })).toBe(false);
		expect(hasJsonLd(html, { "@type": "LocalBusiness" })).toBe(false);
	});

	const context = {
		origin: SITE,
		channel: "wordpress" as const,
		mode: "publish" as const,
		answer: null,
		hostedToken: null,
	};
	const fetchHtml =
		(body: string, status = HTTP_OK) =>
		async (url: URL) => ({ url: url.toString(), status, body });

	it("confirms a published FAQ and reports the missing FAQPage markup", async () => {
		const result = await verifyAsset(validateAsset("faq", faq, DOMAIN), context, { fetchPage: fetchHtml(html) });
		expect(result.status).toBe("partial");
		expect(result.checks).toEqual([
			{ label: faq.items[0]?.question, ok: true },
			{ label: "JSON-LD FAQPage", ok: false },
		]);
	});

	it("checks the title and description of a page", async () => {
		const meta = validateAsset(
			"meta",
			{ url: `${SITE}/tarifs`, title: "Tarifs", description: "Nos prix & offres" },
			DOMAIN,
		);
		expect((await verifyAsset(meta, context, { fetchPage: fetchHtml(html) })).status).toBe("ok");
	});

	it("skips drafts and reports unreachable pages", async () => {
		const asset = validateAsset("faq", faq, DOMAIN);
		expect((await verifyAsset(asset, { ...context, mode: "draft" })).status).toBe("skipped");
		const gone = await verifyAsset(validateAsset("llms-txt", { content: "# A" }, DOMAIN), context, {
			fetchPage: fetchHtml("", HTTP_GONE),
		});
		expect(gone.status).toBe("unreachable");
	});

	it("reads robots.txt as crawlers do", async () => {
		const rules = validateAsset("robots-rules", { allow: ["OAI-SearchBot"], disallow: ["BadBot"] }, DOMAIN);
		const robots = "User-agent: *\nAllow: /\n\nUser-agent: BadBot\nDisallow: /\n";
		expect((await verifyAsset(rules, context, { fetchPage: fetchHtml(robots) })).status).toBe("ok");
	});

	it("checks the hosted script is on the page, and says AI crawlers may not run it", async () => {
		const jsonld = validateAsset("jsonld", { scope: "site", json: { "@type": "Organization", name: "Acme" } }, DOMAIN);
		const hosted = { ...context, channel: "hosted" as const, hostedToken: "tok" };
		const page = '<script src="https://app.mentazia.com/api/hosted/tok/schema.js" async></script>';
		const result = await verifyAsset(jsonld, hosted, { fetchPage: fetchHtml(page) });
		expect(result.status).toBe("ok");
		expect(result.note).toBeTruthy();
	});
});
