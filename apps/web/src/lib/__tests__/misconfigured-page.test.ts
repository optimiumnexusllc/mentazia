import { describe, expect, it } from "vitest";
import { misconfiguredPage } from "../misconfigured-page";

const page = () =>
	new Response("<html>Configuration manquante</html>", {
		headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
	});

describe("a page served while the environment is incomplete", () => {
	it("is an outage: 503, retried later, never cached or indexed", async () => {
		const response = misconfiguredPage(page(), false);
		expect(response.status).toBe(503);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(response.headers.get("retry-after")).toBeTruthy();
		expect(response.headers.get("x-robots-tag")).toBe("noindex");
		expect(await response.text()).toContain("Configuration manquante");
	});

	it("leaves pages alone once the environment is complete, and anything that is not a page", () => {
		const ok = page();
		expect(misconfiguredPage(ok, true)).toBe(ok);
		const json = Response.json({ status: "ok" });
		expect(misconfiguredPage(json, false)).toBe(json);
	});
});
