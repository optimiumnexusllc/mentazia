import { describe, expect, it } from "vitest";
import { scrubDetails, securityRetentionDays } from "./audit";

describe("the security log never keeps a secret", () => {
	it("drops anything named like a password, a token, a key or a code", () => {
		expect(
			scrubDetails({
				password: "hunter2",
				newPassword: "x",
				token: "t",
				apiKey: "k",
				backupCode: "c",
				role: "admin",
				brands: ["b1", "b2"],
				expiresInDays: 90,
			}),
		).toEqual({ role: "admin", brands: ["b1", "b2"], expiresInDays: 90 });
	});

	it("keeps only plain values", () => {
		expect(scrubDetails({ nested: { password: "x" }, fn: () => 1, ok: true })).toEqual({ ok: true });
	});
});

describe("securityRetentionDays", () => {
	it("defaults to a year and never goes below a month", () => {
		expect(securityRetentionDays({})).toBe(365);
		expect(securityRetentionDays({ SECURITY_EVENTS_RETENTION_DAYS: "90" })).toBe(90);
		expect(securityRetentionDays({ SECURITY_EVENTS_RETENTION_DAYS: "1" })).toBe(30);
		expect(securityRetentionDays({ SECURITY_EVENTS_RETENTION_DAYS: "abc" })).toBe(365);
	});
});
