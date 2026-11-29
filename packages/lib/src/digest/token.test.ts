import { describe, expect, it } from "vitest";
import { signEmailToken, verifyEmailToken } from "./token";

const KEY = "test-secret-test-secret-test-secret";

describe("email tokens", () => {
	it("round-trips a user id", () => {
		const token = signEmailToken("unsubscribe-digest", "user_123", KEY);
		expect(verifyEmailToken("unsubscribe-digest", token, KEY)).toBe("user_123");
	});

	it("rejects a token signed with another key", () => {
		const token = signEmailToken("unsubscribe-digest", "user_123", "other-key");
		expect(verifyEmailToken("unsubscribe-digest", token, KEY)).toBeNull();
	});

	it("rejects a token whose user id was swapped", () => {
		const token = signEmailToken("unsubscribe-digest", "user_123", KEY);
		const forged = `${Buffer.from("user_999").toString("base64url")}.${token.split(".")[1]}`;
		expect(verifyEmailToken("unsubscribe-digest", forged, KEY)).toBeNull();
	});

	it("rejects malformed tokens", () => {
		for (const token of ["", "abc", "a.b.c", ".sig", "id."]) {
			expect(verifyEmailToken("unsubscribe-digest", token, KEY)).toBeNull();
		}
	});
});
