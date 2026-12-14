import { describe, expect, it } from "vitest";
import { adminTwoFactorRequired } from "./admin-mfa";
import { securityPosture } from "./posture";

const SECRET = "s".repeat(48);
const ids = (env: Record<string, string>) => securityPosture({ BETTER_AUTH_SECRET: SECRET, ...env }).map((f) => f.id);

describe("securityPosture", () => {
	it("blocks a cloud go-live with open sign-up and no Turnstile, and warns when sign-up is invite-only", () => {
		const open = securityPosture({ BETTER_AUTH_SECRET: SECRET, DEPLOYMENT_MODE: "cloud", CLOUD_SIGNUP_ALLOWLIST: "*" });
		expect(open.find((f) => f.id === "turnstile-missing")?.level).toBe("blocking");
		const invite = securityPosture({
			BETTER_AUTH_SECRET: SECRET,
			DEPLOYMENT_MODE: "cloud",
			CLOUD_SIGNUP_ALLOWLIST: "@a.com",
		});
		expect(invite.find((f) => f.id === "turnstile-missing")?.level).toBe("warning");
		expect(ids({ DEPLOYMENT_MODE: "cloud", TURNSTILE_SECRET_KEY: "k", VITE_TURNSTILE_SITE_KEY: "s" })).not.toContain(
			"turnstile-missing",
		);
	});

	it("flags instance admin keys, and blocks one too short to be random", () => {
		expect(ids({ ADMIN_API_KEYS: "x".repeat(40) })).toEqual(["admin-api-keys-set"]);
		expect(ids({ ADMIN_API_KEYS: "read:short" })).toContain("admin-api-key-short");
	});

	it("notes a rotation left half done", () => {
		expect(ids({ BETTER_AUTH_SECRET_PREVIOUS: "p".repeat(40) })).toContain("secret-rotation-pending");
	});
});

describe("adminTwoFactorRequired", () => {
	it("is on by default, off only when said so, and left to the identity provider in white-label", () => {
		expect(adminTwoFactorRequired({ DEPLOYMENT_MODE: "cloud" })).toBe(true);
		expect(adminTwoFactorRequired({ DEPLOYMENT_MODE: "local" })).toBe(true);
		expect(adminTwoFactorRequired({ DEPLOYMENT_MODE: "cloud", ADMIN_TWO_FACTOR: "off" })).toBe(false);
		expect(adminTwoFactorRequired({ DEPLOYMENT_MODE: "whitelabel" })).toBe(false);
		expect(adminTwoFactorRequired({ DEPLOYMENT_MODE: "whitelabel", ADMIN_TWO_FACTOR: "required" })).toBe(true);
	});
});
