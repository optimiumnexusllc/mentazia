/**
 * Server functions for providing deployment configuration to the client.
 */

import { createServerFn } from "@tanstack/react-start";
import { CRISP_WEBSITE_ID } from "@workspace/config/constants";
import { getDeploymentModeFromEnv, getEnvValidationState } from "@workspace/config/env";
import type { ClientConfig } from "@workspace/config/types";
import { getDeployment } from "@workspace/deployment";
import { getDefaultDelayHours } from "@workspace/lib/constants";
import { countUsers } from "@workspace/lib/db/provisioning";
import { storedCredentialsLoaded, withStoredCredentials } from "@workspace/lib/secrets";
import { getFreshSession, isConfirmedPlatformAdmin } from "@/lib/auth/helpers";
import { hostsFromEnv } from "@/lib/site-routing";

export type PublicClientConfig = Omit<ClientConfig, "branding"> & {
	branding: Omit<ClientConfig["branding"], "onboardingRedirectUrl">;
	/** The public site's host when it is served apart from the app (PUBLIC_SITE_URL), else null. */
	siteHost: string | null;
};

/**
 * Get the client-safe deployment configuration.
 * This server function is called in the root route's loader
 * so the config is available to all routes via context.
 *
 * IMPORTANT: The return value must be fully serializable (no functions, classes, etc.).
 * BrandingConfig.onboardingRedirectUrl is a function, so we strip it and send the
 * raw template string instead. The client can reconstruct the function if needed.
 */
function resolvePosthogKey(): string | undefined {
	if (process.env.DISABLE_TELEMETRY) return undefined;
	return process.env.VITE_POSTHOG_KEY || undefined;
}

const DEFAULT_POSTHOG_HOST = "https://eu.i.posthog.com";
// What the Content-Security-Policy lets the browser reach (lib/content-security-policy.ts).
const POSTHOG_HOST = /^https:\/\/([a-z0-9-]+\.)*posthog\.com\/?$/;

/** Read at runtime, unlike import.meta.env, so the region set in .env reaches a prebuilt image. */
export function resolvePosthogHost(): string {
	const host = process.env.VITE_POSTHOG_HOST?.trim() ?? "";
	return POSTHOG_HOST.test(host) ? host.replace(/\/$/, "") : DEFAULT_POSTHOG_HOST;
}

export function resolveCrispWebsiteId(): string | undefined {
	const mode = getDeploymentModeFromEnv();
	if (mode !== "cloud" && mode !== "demo") return undefined;
	return process.env.VITE_CRISP_WEBSITE_ID || CRISP_WEBSITE_ID || undefined;
}

export const getClientConfig = createServerFn({ method: "GET" }).handler(async (): Promise<PublicClientConfig> => {
	const deployment = getDeployment();

	const { onboardingRedirectUrl, ...serializableBranding } = deployment.branding;

	const userCount = await countUsers();
	const hasUsers = userCount > 0;
	// Cloud is public self-serve, so registration is always open. Otherwise it's
	// only reachable in local mode before the first user signs up — once the
	// instance is bootstrapped, both the UI and API reject signups.
	const canRegister = deployment.features.selfServeSignup || (deployment.mode === "local" && !hasUsers);

	return {
		siteHost: hostsFromEnv()?.site.host ?? null,
		mode: deployment.mode,
		features: deployment.features,
		branding: serializableBranding,
		analytics: {
			plausibleDomain: process.env.VITE_PLAUSIBLE_DOMAIN,
			clarityProjectId: process.env.VITE_CLARITY_PROJECT_ID,
			posthogKey: resolvePosthogKey(),
			posthogHost: resolvePosthogHost(),
			crispWebsiteId: resolveCrispWebsiteId(),
		},
		defaultDelayHours: getDefaultDelayHours(),
		canRegister,
		hasUsers,
		turnstileSiteKey: deployment.mode === "cloud" ? process.env.VITE_TURNSTILE_SITE_KEY || undefined : undefined,
	};
});

/**
 * Which integrations are missing is a map of the deployment, so a public
 * production instance only says that something is; the list goes to its
 * operator (a local instance, a development server, or an instance admin).
 */
async function mayListMissingEnv(mode: string): Promise<boolean> {
	if (mode === "local" || process.env.NODE_ENV !== "production") return true;
	try {
		return await isConfirmedPlatformAdmin(await getFreshSession());
	} catch {
		return false;
	}
}

export const getEnvValidationStateFn = createServerFn({ method: "GET" }).handler(async () => {
	await storedCredentialsLoaded();
	const envState = getEnvValidationState(withStoredCredentials());
	if (envState.isValid) return { mode: envState.mode, missing: [], isValid: true };
	return {
		mode: envState.mode,
		missing: (await mayListMissingEnv(envState.mode)) ? envState.missing : [],
		isValid: false,
	};
});
