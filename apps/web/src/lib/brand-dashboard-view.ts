import type { BrandTrackingState } from "@workspace/lib/brand-state";

export type BrandDashboardView = "wizard" | "load-error" | "dashboard";

/**
 * Once the first-brand wizard is up it stays up until its save completes: a refetch
 * on window focus must not unmount a review in progress. A brand that failed to load
 * gets an error to retry, not a wizard that has no brand to analyze.
 */
export function brandDashboardView(input: {
	isLoading: boolean;
	failed: boolean;
	trackingState: BrandTrackingState | undefined;
	wizardOpen: boolean;
}): BrandDashboardView {
	if (input.wizardOpen) return "wizard";
	if (input.isLoading) return "dashboard";
	if (input.trackingState === undefined) return input.failed ? "load-error" : "wizard";
	return input.trackingState === "onboarding" ? "wizard" : "dashboard";
}
