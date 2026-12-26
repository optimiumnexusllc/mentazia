import { afterEach, describe, expect, it, vi } from "vitest";
import { type FetchedPage, safeFetch as realSafeFetch, type safeFetch, UnsafeUrlError } from "./site-audit/safe-fetch";
import { getWebsiteExcerpt, MAX_EXCERPT_CHARS } from "./website-excerpt";

type FakeResponse = Response;

const HUGE_LINE_WORDS = 200_000;
const HOSTILE_LEVELS = 5_000;
const SERVER_ERROR = 500;
const FAST_MS = 1_000;

function response(opts: { status?: number; contentType?: string; body?: string }): FakeResponse {
	const { status = 200, contentType = "text/plain", body = "" } = opts;
	return new Response(body, { status, headers: { "content-type": contentType } });
}

function page(opts: { status?: number; contentType?: string; body?: string }): FetchedPage {
	const { status = 200, contentType = "text/plain", body = "" } = opts;
	return { url: "", status, headers: new Headers({ "content-type": contentType }), body, elapsedMs: 0 };
}

/** Jina goes through the global fetch; the direct tier through the injected safeFetch. */
function stubFetch(tiers: { jina?: FakeResponse | (() => never); direct?: FetchedPage }) {
	const fetchMock = vi.fn(async (input: unknown) => {
		if (!String(input).startsWith("https://r.jina.ai/") || !tiers.jina) throw new Error("unexpected fetch");
		return typeof tiers.jina === "function" ? tiers.jina() : tiers.jina;
	});
	vi.stubGlobal("fetch", fetchMock);
	const fetchPage = vi.fn<typeof safeFetch>(async () => {
		if (!tiers.direct) throw new Error("unexpected direct call");
		return tiers.direct;
	});
	return { fetchMock, fetchPage, deps: { fetchPage } };
}

function headersOf(call: unknown[]): Record<string, string> {
	return (call[1] as { headers: Record<string, string> }).headers;
}

// A real article so tier 2 exercises linkedom + Readability for real.
const ARTICLE_HTML = `<!DOCTYPE html>
<html><head><title>Acme Robotics</title></head>
<body>
	<nav>Home About Careers Contact</nav>
	<article>
		<h1>Acme Robotics builds warehouse automation</h1>
		<p>Acme Robotics designs autonomous mobile robots that move inventory through
		fulfillment centers, replacing fixed conveyor systems with fleets that route
		themselves around obstacles. The company sells to mid-market retailers who need
		to scale peak-season throughput without rebuilding their warehouses, and its
		software coordinates hundreds of robots from a single control plane.</p>
		<p>Founded in 2019, Acme now operates in twelve distribution centers across
		North America and reports that its robots cut order-picking time roughly in half.</p>
	</article>
	<footer>Copyright Acme Robotics</footer>
</body></html>`;

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.clearAllMocks();
});

describe("getWebsiteExcerpt", () => {
	it("returns Jina content and skips the fallback when Jina succeeds", async () => {
		const { fetchMock, fetchPage, deps } = stubFetch({
			jina: response({ contentType: "text/plain", body: "# Acme\nFrom Jina reader" }),
		});

		const excerpt = await getWebsiteExcerpt("acme.com", deps);

		expect(excerpt).toContain("From Jina reader");
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchPage).not.toHaveBeenCalled();
		expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://r.jina.ai/https://acme.com");
	});

	it("prepends a scheme to a bare domain that carries a path", async () => {
		const { fetchMock, deps } = stubFetch({ jina: response({ body: "content" }) });

		await getWebsiteExcerpt("nike.com/golf", deps);

		expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://r.jina.ai/https://nike.com/golf");
	});

	it("preserves an absolute page URL through both excerpt sources", async () => {
		const pageUrl = "https://www.nike.com/golf?category=clubs#featured";
		const { fetchMock, fetchPage, deps } = stubFetch({
			jina: response({ status: 401 }),
			direct: page({ contentType: "text/html; charset=utf-8", body: ARTICLE_HTML }),
		});

		await getWebsiteExcerpt(pageUrl, deps);

		expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`https://r.jina.ai/${pageUrl}`);
		expect(String(fetchPage.mock.calls[0]?.[0])).toBe(pageUrl);
	});

	it("sends an Authorization header to Jina when JINA_API_KEY is set", async () => {
		vi.stubEnv("JINA_API_KEY", "jina_test_key");
		const { fetchMock, deps } = stubFetch({ jina: response({ body: "content" }) });

		await getWebsiteExcerpt("acme.com", deps);

		expect(headersOf(fetchMock.mock.calls[0] ?? []).Authorization).toBe("Bearer jina_test_key");
	});

	it("sends no Authorization header when JINA_API_KEY is unset", async () => {
		vi.stubEnv("JINA_API_KEY", "");
		const { fetchMock, deps } = stubFetch({ jina: response({ body: "content" }) });

		await getWebsiteExcerpt("acme.com", deps);

		expect(headersOf(fetchMock.mock.calls[0] ?? []).Authorization).toBeUndefined();
	});

	it("falls back to a guarded fetch + Readability when Jina is blocked (401)", async () => {
		const { fetchPage, deps } = stubFetch({
			jina: response({ status: 401 }),
			direct: page({ contentType: "text/html; charset=utf-8", body: ARTICLE_HTML }),
		});

		const excerpt = await getWebsiteExcerpt("acme.com", deps);

		expect(excerpt).toContain("autonomous mobile robots");
		// Readability strips chrome like the nav and returns clean text (no HTML tags).
		expect(excerpt).not.toContain("Careers");
		expect(excerpt).not.toContain("<p>");
		expect(fetchPage).toHaveBeenCalledTimes(1);
	});

	it("keeps headings and list items when falling back to Readability", async () => {
		const html = ARTICLE_HTML.replace(
			"</article>",
			`<h2>Products</h2>
		<ul>
			<li>Picker fleet for small-parts fulfillment</li>
			<li>Pallet movers for cross-docking</li>
		</ul>
		</article>`,
		);
		const { deps } = stubFetch({
			jina: response({ status: 401 }),
			direct: page({ contentType: "text/html", body: html }),
		});

		const lines = (await getWebsiteExcerpt("acme.com", deps)).split("\n");

		expect(lines).toContain("## Products");
		expect(lines).toContain("- Picker fleet for small-parts fulfillment");
		expect(lines).toContain("- Pallet movers for cross-docking");
	});

	it("continues past Jina when it throws (network error)", async () => {
		const { fetchPage, deps } = stubFetch({
			jina: () => {
				throw new Error("network down");
			},
			direct: page({ contentType: "text/html", body: ARTICLE_HTML }),
		});

		expect(await getWebsiteExcerpt("acme.com", deps)).toContain("autonomous mobile robots");
		expect(fetchPage).toHaveBeenCalledTimes(1);
	});

	it("returns an empty string when both tiers fail", async () => {
		const { deps } = stubFetch({ jina: response({ status: 401 }), direct: page({ status: 500 }) });

		expect(await getWebsiteExcerpt("acme.com", deps)).toBe("");
	});

	it("never reads a site that points to an internal address", async () => {
		const { deps } = stubFetch({ jina: response({ status: 401 }) });
		deps.fetchPage.mockImplementation((url, options) => realSafeFetch(url, options));

		expect(await getWebsiteExcerpt("http://[::ffff:a9fe:a9fe]/latest/meta-data/", deps)).toBe("");
		await expect(deps.fetchPage.mock.results[0]?.value).rejects.toThrow(UnsafeUrlError);
	});

	it("asks the guarded fetch to cap the body", async () => {
		const { fetchPage, deps } = stubFetch({ jina: response({ status: 401 }), direct: page({ status: 500 }) });

		await getWebsiteExcerpt("acme.com", deps);

		expect(fetchPage.mock.calls[0]?.[1]?.maxBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
	});

	it("caps the excerpt at 200 lines", async () => {
		const body = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
		const { deps } = stubFetch({ jina: response({ body }) });

		const excerpt = await getWebsiteExcerpt("acme.com", deps);

		expect(excerpt.split("\n")).toHaveLength(200);
		expect(excerpt).toContain("line 199");
		expect(excerpt).not.toContain("line 200");
	});

	it("caps the excerpt's length when a single line is huge", async () => {
		const { deps } = stubFetch({ jina: response({ body: `# Acme\n${"word ".repeat(HUGE_LINE_WORDS)}` }) });

		const excerpt = await getWebsiteExcerpt("acme.com", deps);

		expect(excerpt.startsWith("# Acme\nword")).toBe(true);
		expect(excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARS);
	});

	it("refuses a deeply nested page in milliseconds instead of parsing it", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const { deps } = stubFetch({
			jina: response({ status: SERVER_ERROR }),
			direct: page({ contentType: "text/html", body: "<div>".repeat(HOSTILE_LEVELS) }),
		});

		const start = performance.now();
		const excerpt = await getWebsiteExcerpt("acme.com", deps);

		expect(performance.now() - start).toBeLessThan(FAST_MS);
		expect(excerpt).toBe("");
		expect(console.warn).toHaveBeenCalledWith(
			expect.stringContaining("readability failed"),
			expect.objectContaining({ name: "HtmlTooComplexError" }),
		);
	});

	it("returns an empty string for an empty URL without fetching", async () => {
		const { fetchMock, fetchPage, deps } = stubFetch({});
		expect(await getWebsiteExcerpt("", deps)).toBe("");
		expect(fetchMock).not.toHaveBeenCalled();
		expect(fetchPage).not.toHaveBeenCalled();
	});
});
