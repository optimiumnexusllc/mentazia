import { getEnvValidationState } from "@workspace/config/env";
import { storedCredentialsLoaded, withStoredCredentials } from "@workspace/lib/secrets";

const SERVICE_UNAVAILABLE = 503;
const RETRY_AFTER_SECONDS = "300";

export async function envIsValid(): Promise<boolean> {
	await storedCredentialsLoaded();
	return getEnvValidationState(withStoredCredentials()).isValid;
}

/**
 * While the environment is incomplete every page renders the missing-configuration notice under its own title:
 * it must read as an outage, never be cached as the page or indexed.
 */
export function misconfiguredPage(response: Response, valid: boolean): Response {
	if (valid || !response.headers.get("content-type")?.includes("text/html")) return response;
	const headers = new Headers(response.headers);
	headers.set("cache-control", "no-store");
	headers.set("retry-after", RETRY_AFTER_SECONDS);
	headers.set("x-robots-tag", "noindex");
	return new Response(response.body, { status: SERVICE_UNAVAILABLE, headers });
}
