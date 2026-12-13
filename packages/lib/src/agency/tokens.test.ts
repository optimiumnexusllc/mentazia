import { describe, expect, it } from "vitest";
import { hashAccessToken, hashesMatch, isLinkUsable, isWellFormedToken, newAccessToken, tokenHint } from "./tokens";

const NOW = new Date("2026-12-01T12:00:00Z");

describe("access tokens", () => {
	it("are long, random and say which kind of link they open", () => {
		const a = newAccessToken("dashboard");
		const b = newAccessToken("dashboard");
		expect(a).not.toBe(b);
		expect(a).toMatch(/^mzd_[A-Za-z0-9_-]{43}$/);
		expect(newAccessToken("feed")).toMatch(/^mzf_/);
		expect(isWellFormedToken(a, "dashboard")).toBe(true);
		expect(isWellFormedToken(a, "feed")).toBe(false);
	});

	it("turns away anything that isn't a token before it reaches the database", () => {
		expect(isWellFormedToken("")).toBe(false);
		expect(isWellFormedToken("mzd_short")).toBe(false);
		expect(isWellFormedToken(`mzd_${"a".repeat(42)}'`)).toBe(false);
		expect(isWellFormedToken(`${newAccessToken("dashboard")}x`)).toBe(false);
	});

	it("stores a hash that matches only its own token", () => {
		const token = newAccessToken("feed");
		const hash = hashAccessToken(token);
		expect(hash).not.toContain(token);
		expect(hashesMatch(hash, hashAccessToken(token))).toBe(true);
		expect(hashesMatch(hash, hashAccessToken(newAccessToken("feed")))).toBe(false);
		expect(hashesMatch(hash, "")).toBe(false);
	});

	it("shows only a short hint", () => {
		const token = newAccessToken("dashboard");
		expect(tokenHint(token)).toBe(`${token.slice(0, 8)}…`);
	});

	it("stops working once revoked or past its expiry", () => {
		expect(isLinkUsable({ revokedAt: null, expiresAt: null }, NOW)).toBe(true);
		expect(isLinkUsable({ revokedAt: null, expiresAt: new Date("2026-12-02T00:00:00Z") }, NOW)).toBe(true);
		expect(isLinkUsable({ revokedAt: null, expiresAt: NOW }, NOW)).toBe(false);
		expect(isLinkUsable({ revokedAt: new Date("2026-11-01T00:00:00Z"), expiresAt: null }, NOW)).toBe(false);
	});
});
