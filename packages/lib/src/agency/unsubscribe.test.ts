import { describe, expect, it } from "vitest";
import { signEmailToken } from "../digest/token";
import { signReportUnsubscribe, verifyReportUnsubscribe } from "./unsubscribe";

const KEY = "test-secret-at-least-sixteen";

describe("report unsubscribe links", () => {
	it("name the brand and the recipient they were issued for", () => {
		const token = signReportUnsubscribe("brand-1", "Client@Example.com", KEY);
		expect(verifyReportUnsubscribe(token, KEY)).toEqual({ brandId: "brand-1", email: "client@example.com" });
	});

	it("reject forged, altered or digest tokens", () => {
		const token = signReportUnsubscribe("brand-1", "client@example.com", KEY);
		expect(verifyReportUnsubscribe(token, "another-secret-of-length")).toBeNull();
		expect(verifyReportUnsubscribe(`${token}x`, KEY)).toBeNull();
		expect(
			verifyReportUnsubscribe(signEmailToken("unsubscribe-digest", "brand-1|client@example.com", KEY), KEY),
		).toBeNull();
	});
});
