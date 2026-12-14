import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/lib/db/db", () => ({ db: {} }));

const { addressGroup } = await import("../client-address");
const { emailLimitKey, limitFromEnv } = await import("../public-limits");
const { publicCaptchaSiteKey, verifyCaptcha } = await import("../turnstile");

describe("addressGroup", () => {
	it("limits an IPv6 subscriber by their whole /64, however the address is written", () => {
		const one = addressGroup("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
		expect(addressGroup("2001:0db8:0001:0002::1")).toBe(one);
		expect(addressGroup("2001:db8:1:2:ffff::%eth0")).toBe(one);
		expect(addressGroup("2001:db8:1:3::1")).not.toBe(one);
		expect(addressGroup("::1")).toBe("0:0:0:0::/64");
	});

	it("keeps IPv4 whole, including IPv4 written as IPv6", () => {
		expect(addressGroup("203.0.113.7")).toBe("203.0.113.7");
		expect(addressGroup("::ffff:203.0.113.7")).toBe("203.0.113.7");
		expect(addressGroup("203.0.113.8")).not.toBe(addressGroup("203.0.113.7"));
		expect(addressGroup("unknown")).toBe("unknown");
	});
});

describe("emailLimitKey", () => {
	it("counts an inbox once, whatever tag or case it is written with", () => {
		expect(emailLimitKey("Awa+audit1@Example.com")).toBe("awa@example.com");
		expect(emailLimitKey("awa+2@example.com")).toBe(emailLimitKey("awa@example.com"));
		expect(emailLimitKey("a.w.a+x@googlemail.com")).toBe("awa@gmail.com");
		expect(emailLimitKey("a.wa@example.com")).toBe("a.wa@example.com");
	});
});

describe("limitFromEnv", () => {
	const FALLBACK = 5;
	const SET = 12;
	it("reads a whole number, and falls back on anything else", () => {
		expect(limitFromEnv("X", FALLBACK, { X: String(SET) })).toBe(SET);
		expect(limitFromEnv("X", FALLBACK, { X: "0" })).toBe(0);
		expect(limitFromEnv("X", FALLBACK, { X: "-1" })).toBe(FALLBACK);
		expect(limitFromEnv("X", FALLBACK, { X: "lots" })).toBe(FALLBACK);
		expect(limitFromEnv("X", FALLBACK, {})).toBe(FALLBACK);
	});
});

describe("Turnstile on the public forms", () => {
	const OVERSIZED_TOKEN = 3000;
	const KEYS = {
		TURNSTILE_SECRET_KEY: "secret-live",
		VITE_TURNSTILE_SITE_KEY: "0x4AAAAAAA",
		PUBLIC_SITE_URL: "https://www.mentazia.com",
		APP_URL: "https://app.mentazia.com",
	};

	function siteverify(answer: Record<string, unknown>) {
		const calls: URLSearchParams[] = [];
		const fetcher = (async (_url: string, init?: RequestInit) => {
			calls.push(init?.body as URLSearchParams);
			return Response.json(answer);
		}) as typeof fetch;
		return { calls, fetcher };
	}

	it("is off unless both keys are set, and then lets every form through", async () => {
		expect(publicCaptchaSiteKey({ VITE_TURNSTILE_SITE_KEY: "0x4AAAAAAA" })).toBeNull();
		expect(publicCaptchaSiteKey(KEYS)).toBe("0x4AAAAAAA");
		const { calls, fetcher } = siteverify({ success: false });
		expect(await verifyCaptcha(null, "203.0.113.7", { env: {}, fetch: fetcher })).toBe(true);
		expect(calls).toHaveLength(0);
	});

	it("asks Cloudflare about the token with the visitor's address, and accepts only our own hosts", async () => {
		const good = siteverify({ success: true, hostname: "www.mentazia.com" });
		expect(await verifyCaptcha("token-1", "203.0.113.7", { env: KEYS, fetch: good.fetcher })).toBe(true);
		expect(Object.fromEntries(good.calls[0] ?? [])).toEqual({
			secret: "secret-live",
			response: "token-1",
			remoteip: "203.0.113.7",
		});
		const elsewhere = siteverify({ success: true, hostname: "evil.example" });
		expect(await verifyCaptcha("token-1", "203.0.113.7", { env: KEYS, fetch: elsewhere.fetcher })).toBe(false);
		const refused = siteverify({ success: false, "error-codes": ["invalid-input-response"] });
		expect(await verifyCaptcha("token-1", "203.0.113.7", { env: KEYS, fetch: refused.fetcher })).toBe(false);
	});

	it("refuses a missing or oversized token without asking, and a network failure", async () => {
		const { calls, fetcher } = siteverify({ success: true, hostname: "www.mentazia.com" });
		expect(await verifyCaptcha(null, "203.0.113.7", { env: KEYS, fetch: fetcher })).toBe(false);
		expect(await verifyCaptcha("x".repeat(OVERSIZED_TOKEN), "203.0.113.7", { env: KEYS, fetch: fetcher })).toBe(false);
		expect(calls).toHaveLength(0);
		const down = (async () => {
			throw new TypeError("fetch failed");
		}) as typeof fetch;
		const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
		expect(await verifyCaptcha("token-1", "203.0.113.7", { env: KEYS, fetch: down })).toBe(false);
		quiet.mockRestore();
	});
});
