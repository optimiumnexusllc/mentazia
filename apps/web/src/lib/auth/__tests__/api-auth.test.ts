/** The instance admin key: a static list compared in constant time, and the one
 * credential resolved without a database. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { principalScopes, resolveApiAuth } from "@/lib/auth/api-auth";

const verifyApiKey = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/server", () => ({ auth: { api: { verifyApiKey } } }));
const recordSecurityEvent = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@workspace/lib/security/audit", () => ({ recordSecurityEvent }));

const KEY_1 = "key-1-0123456789abcdefghijklmnopqrstuv";
const KEY_2 = "key-2-0123456789abcdefghijklmnopqrstuv";
const KEY_3 = "key-3-0123456789abcdefghijklmnopqrstuv";

function bearer(token: string | null): Request {
	return new Request("http://localhost/api/v1/brands", {
		headers: token === null ? {} : { Authorization: token },
	});
}

afterEach(() => {
	vi.unstubAllEnvs();
	vi.clearAllMocks();
});

describe("resolveApiAuth, for an instance admin key", () => {
	it("accepts a configured key, and asks the database nothing", async () => {
		vi.stubEnv("ADMIN_API_KEYS", `${KEY_1},${KEY_2},${KEY_3}`);

		await expect(resolveApiAuth(bearer(`Bearer ${KEY_1}`))).resolves.toEqual({
			auth: { kind: "admin", scopes: null, organizationId: null },
		});
		expect(verifyApiKey).not.toHaveBeenCalled();
	});

	it("accepts any of them, since the list is the whole grant", async () => {
		vi.stubEnv("ADMIN_API_KEYS", `${KEY_1},${KEY_2},${KEY_3}`);

		for (const key of [KEY_2, KEY_3]) {
			await expect(resolveApiAuth(bearer(`Bearer ${key}`))).resolves.toMatchObject({ auth: { kind: "admin" } });
		}
	});

	it("sends a key it does not recognize on to be looked up instead", async () => {
		vi.stubEnv("ADMIN_API_KEYS", KEY_1);
		verifyApiKey.mockResolvedValue({ valid: false });

		await expect(resolveApiAuth(bearer("Bearer wrong-key"))).resolves.toMatchObject({ failure: { status: 401 } });
		expect(verifyApiKey).toHaveBeenCalled();
	});

	it("is nobody's admin when the list is empty, so an empty env grants nothing", async () => {
		vi.stubEnv("ADMIN_API_KEYS", "");
		verifyApiKey.mockResolvedValue({ valid: false });

		await expect(resolveApiAuth(bearer(`Bearer ${KEY_1}`))).resolves.toMatchObject({ failure: { status: 401 } });
	});

	it("refuses a request carrying no Bearer token at all", async () => {
		vi.stubEnv("ADMIN_API_KEYS", KEY_1);

		for (const header of [null, "", "Basic abc123", "Bearer "]) {
			await expect(resolveApiAuth(bearer(header))).resolves.toMatchObject({ failure: { status: 401 } });
		}
		expect(verifyApiKey).not.toHaveBeenCalled();
	});

	it("ignores a configured key too short to be random, rather than accepting a password", async () => {
		vi.stubEnv("ADMIN_API_KEYS", `admin123,${KEY_1}`);
		verifyApiKey.mockResolvedValue({ valid: false });

		await expect(resolveApiAuth(bearer("Bearer admin123"))).resolves.toMatchObject({ failure: { status: 401 } });
		await expect(resolveApiAuth(bearer(`Bearer ${KEY_1}`))).resolves.toMatchObject({ auth: { kind: "admin" } });
	});

	it("gives a key written read:<key> reading only", async () => {
		vi.stubEnv("ADMIN_API_KEYS", `read:${KEY_2}`);

		const result = await resolveApiAuth(bearer(`Bearer ${KEY_2}`));
		expect("auth" in result && [...principalScopes(result.auth)]).toEqual(["read"]);
	});
});

describe("the security log of an instance admin key's use", () => {
	it("records the address the proxy saw, not one the caller wrote into X-Forwarded-For", async () => {
		vi.stubEnv("ADMIN_API_KEYS", KEY_1);
		vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
		const request = new Request("http://localhost/api/v1/brands", {
			headers: { Authorization: `Bearer ${KEY_1}`, "X-Forwarded-For": "203.0.113.9, 198.51.100.7" },
		});

		await resolveApiAuth(request);

		expect(recordSecurityEvent).toHaveBeenCalledWith(
			expect.objectContaining({ action: "admin.api_key_used", ipAddress: "198.51.100.7" }),
		);
	});
});
