import { isElmoHosted } from "@workspace/config/legal";
import type { DeploymentMode } from "@workspace/config/types";
import { initAdTags } from "@workspace/ui/lib/ad-tags";
import { initClarity } from "@/lib/clarity";
import { initCrisp } from "@/lib/crisp";
import { initAnalytics } from "@/lib/posthog";

export interface TrackerConfig {
	mode: DeploymentMode;
	posthogKey?: string;
	posthogHost: string;
	clarityProjectId?: string;
	crispWebsiteId?: string;
}

/**
 * Starts the third-party tools a deployment configures. Ours wait for the visitor's consent wherever
 * they are, as our cookie policy says; self-hosted deployments answer to their own policies.
 * Returns a stop.
 */
export function startTrackers(config: TrackerConfig): () => void {
	const asksForConsent = isElmoHosted(config.mode);
	const stops = [
		config.posthogKey ? initAnalytics(config.posthogKey, config.posthogHost, asksForConsent) : undefined,
		config.clarityProjectId ? initClarity(config.clarityProjectId, asksForConsent) : undefined,
		asksForConsent ? initAdTags(true) : undefined,
	];
	initCrisp(config.crispWebsiteId, config.mode);
	return () => {
		stops.forEach((stop) => {
			stop?.();
		});
	};
}
