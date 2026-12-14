import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "@/lib/content-security-policy";
import { acceptedScope } from "@/lib/mcp/consent-scope";

function scriptSrc(policy: string): string {
	return policy.split("; ").find((directive) => directive.startsWith("script-src ")) ?? "";
}

describe("contentSecurityPolicy", () => {
	it("allows no inline script on an app page: only the page's nonce, and what it loads", () => {
		const directive = scriptSrc(contentSecurityPolicy("abc123=="));
		expect(directive).toContain("'nonce-abc123=='");
		expect(directive).toContain("'strict-dynamic'");
		expect(directive).not.toContain("'unsafe-inline'");
	});

	it("lets a known inline script run by its hash next to the nonce (the public site's script)", () => {
		const directive = scriptSrc(contentSecurityPolicy("abc123==", ["'sha256-AAAA'"]));
		expect(directive).toContain("'nonce-abc123==' 'sha256-AAAA' 'strict-dynamic'");
		expect(directive).not.toContain("'unsafe-inline'");
	});

	it("falls back to inline scripts only without a nonce (the dev server)", () => {
		expect(scriptSrc(contentSecurityPolicy())).toContain("'unsafe-inline'");
	});
});

describe("acceptedScope, the MCP consent screen", () => {
	const requested = ["openid", "offline_access", "api:read", "api:write"];

	it("drops the write scope unless the person ticks it", () => {
		expect(acceptedScope(requested, false)).toBe("openid offline_access api:read");
		expect(acceptedScope(requested, true)).toBeUndefined();
	});

	it("changes nothing when writing was not asked for", () => {
		expect(acceptedScope(["openid", "api:read"], false)).toBeUndefined();
	});
});
