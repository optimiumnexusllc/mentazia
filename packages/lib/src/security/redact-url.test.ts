import { describe, expect, it } from "vitest";
import { REDACTED, redactSentryEvent, redactUrl } from "./redact-url";

describe("redactUrl", () => {
	it("hides the token of share links, feeds, hosted files, webhooks and the Brand MCP", () => {
		expect(redactUrl("/partage/abcDEF123")).toBe(`/partage/${REDACTED}`);
		expect(redactUrl("/api/feeds/tok123/products.xml")).toBe(`/api/feeds/${REDACTED}/products.xml`);
		expect(redactUrl("/api/hosted/tok123/llms.txt")).toBe(`/api/hosted/${REDACTED}/llms.txt`);
		expect(redactUrl("/api/mobile-money/webhook/pawapay/whtok")).toBe(`/api/mobile-money/webhook/pawapay/${REDACTED}`);
		expect(redactUrl("https://app.example.com/api/brand-mcp/mzm_abc")).toBe(
			`https://app.example.com/api/brand-mcp/${REDACTED}`,
		);
	});

	it("hides credentials in the query string and keeps the rest readable", () => {
		expect(redactUrl("/unsubscribe?token=abc&lang=fr")).toBe(
			`/unsubscribe?token=${encodeURIComponent(REDACTED)}&lang=fr`,
		);
		expect(redactUrl("/app/org/acme/brand/b1/settings?tab=api")).toBe("/app/org/acme/brand/b1/settings?tab=api");
	});

	it("hides a prefixed token wherever it appears", () => {
		expect(redactUrl("/x/mzw_0123456789abcdef/y")).toBe(`/x/${REDACTED}/y`);
	});
});

describe("redactSentryEvent", () => {
	it("rewrites the transaction, the request and the spans of an event", () => {
		const event = redactSentryEvent({
			transaction: "GET /api/feed/secret-token",
			request: { url: "https://app.example.com/partage/secret-token?token=x", query_string: "token=x" },
			spans: [
				{ description: "GET /api/hosted/secret-token/a.txt", data: { "url.path": "/api/hosted/secret-token/a.txt" } },
			],
		});
		expect(JSON.stringify(event)).not.toContain("secret-token");
		expect(event.transaction).toBe(`GET /api/feed/${REDACTED}`);
	});
});
