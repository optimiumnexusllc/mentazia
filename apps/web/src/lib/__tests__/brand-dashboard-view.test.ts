import { describe, expect, it } from "vitest";
import { brandDashboardView } from "../brand-dashboard-view";

const base = { isLoading: false, failed: false, trackingState: undefined, wizardOpen: false } as const;

describe("what the brand dashboard shows", () => {
	it("shows an error to retry, not the wizard, when the brand fails to load", () => {
		expect(brandDashboardView({ ...base, failed: true })).toBe("load-error");
	});

	it("shows the wizard for a brand still onboarding", () => {
		expect(brandDashboardView({ ...base, trackingState: "onboarding" })).toBe("wizard");
	});

	it("keeps the wizard up while it is open, even once a refetch says otherwise", () => {
		expect(brandDashboardView({ ...base, trackingState: "tracked", wizardOpen: true })).toBe("wizard");
		expect(brandDashboardView({ ...base, failed: true, wizardOpen: true })).toBe("wizard");
	});

	it("shows the dashboard for a tracked brand and while the brand loads", () => {
		expect(brandDashboardView({ ...base, trackingState: "tracked" })).toBe("dashboard");
		expect(brandDashboardView({ ...base, isLoading: true })).toBe("dashboard");
	});
});
