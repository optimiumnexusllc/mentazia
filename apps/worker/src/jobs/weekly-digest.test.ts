import { describe, expect, it, vi } from "vitest";
import { weeklyDigestEnabled } from "./weekly-digest";

vi.mock("@workspace/deployment/digest", () => ({ runWeeklyDigest: vi.fn() }));

describe("weeklyDigestEnabled", () => {
	const resend = { RESEND_API_KEY: "re_x", RESEND_FROM_EMAIL: "bilan@mail.mentazia.com" };

	it("runs where e-mail is configured", () => {
		expect(weeklyDigestEnabled({ ...resend, DEPLOYMENT_MODE: "cloud" })).toBe(true);
		expect(weeklyDigestEnabled({ ...resend })).toBe(true);
	});

	it("stays off without Resend, in demo and white-label, or when switched off", () => {
		expect(weeklyDigestEnabled({ DEPLOYMENT_MODE: "cloud" })).toBe(false);
		expect(weeklyDigestEnabled({ ...resend, DEPLOYMENT_MODE: "demo" })).toBe(false);
		expect(weeklyDigestEnabled({ ...resend, DEPLOYMENT_MODE: "whitelabel" })).toBe(false);
		expect(weeklyDigestEnabled({ ...resend, WEEKLY_DIGEST: "off" })).toBe(false);
	});
});
