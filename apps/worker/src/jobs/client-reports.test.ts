import { describe, expect, it, vi } from "vitest";
import { clientReportsEnabled } from "./client-reports";

vi.mock("@workspace/deployment/client-reports", () => ({ runDueClientReports: vi.fn() }));

describe("clientReportsEnabled", () => {
	const resend = { RESEND_API_KEY: "re_x", RESEND_FROM_EMAIL: "rapports@mail.example.com" };

	it("runs where e-mail is configured", () => {
		expect(clientReportsEnabled({ ...resend, DEPLOYMENT_MODE: "cloud" })).toBe(true);
	});

	it("stays off without Resend, in demo and white-label, or when switched off", () => {
		expect(clientReportsEnabled({ DEPLOYMENT_MODE: "cloud" })).toBe(false);
		expect(clientReportsEnabled({ ...resend, DEPLOYMENT_MODE: "demo" })).toBe(false);
		expect(clientReportsEnabled({ ...resend, DEPLOYMENT_MODE: "whitelabel" })).toBe(false);
		expect(clientReportsEnabled({ ...resend, CLIENT_REPORTS: "off" })).toBe(false);
	});
});
