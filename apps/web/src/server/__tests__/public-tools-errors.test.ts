import { describe, expect, it } from "vitest";
import { visitorSafe } from "../public-tools";

describe("visitorSafe", () => {
	it("turns a DNS failure into a plain sentence", () => {
		const error = Object.assign(new Error("getaddrinfo ENOTFOUND exemple.invalid"), { code: "ENOTFOUND" });
		const safe = visitorSafe(error) as Error;
		expect(safe.message).not.toContain("ENOTFOUND");
		expect(safe.message.length).toBeGreaterThan(10);
	});

	it("hides a wrapped network failure", () => {
		const error = new Error("fetch failed", { cause: new Error("connect ECONNREFUSED 10.0.0.1:443") });
		expect((visitorSafe(error) as Error).message).not.toContain("ECONNREFUSED");
	});

	it("drops other system errors so the form's fallback is shown", () => {
		expect(visitorSafe(Object.assign(new Error("EPIPE"), { code: "EPIPE" }))).toBeUndefined();
		expect(visitorSafe("boom")).toBeUndefined();
	});

	it("keeps messages written for people", () => {
		const error = new Error("Cette offre n’existe pas.");
		expect(visitorSafe(error)).toBe(error);
	});
});
