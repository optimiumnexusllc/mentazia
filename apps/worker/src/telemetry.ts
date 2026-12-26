import { PostHog } from "posthog-node";

const DEFAULT_POSTHOG_HOST = "https://eu.i.posthog.com";
const POSTHOG_HOST = /^https:\/\/([a-z0-9-]+\.)*posthog\.com\/?$/;

/** The deployment's own PostHog project, the one the web app reports to. */
function posthogHost(): string {
	const host = process.env.VITE_POSTHOG_HOST?.trim() ?? "";
	return POSTHOG_HOST.test(host) ? host.replace(/\/$/, "") : DEFAULT_POSTHOG_HOST;
}

let client: PostHog | null = null;

function isTelemetryDisabled(): boolean {
	return Boolean(process.env.DISABLE_TELEMETRY);
}

function getClient(): PostHog | null {
	if (isTelemetryDisabled()) return null;
	const key = process.env.VITE_POSTHOG_KEY;
	if (!key || !process.env.DEPLOYMENT_ID) return null;
	if (client) return client;
	client = new PostHog(key, {
		host: posthogHost(),
		flushAt: 20,
		flushInterval: 30_000,
	});
	return client;
}

export function trackWorkerEvent(
	eventName: string,
	properties?: Record<string, string | number | boolean | string[] | undefined>,
): void {
	const ph = getClient();
	if (!ph) return;

	try {
		ph.capture({
			distinctId: process.env.DEPLOYMENT_ID,
			event: eventName,
			properties: {
				deployment_mode: process.env.DEPLOYMENT_MODE ?? "local",
				...properties,
			},
		});
	} catch {
		// Telemetry must never interfere with job processing
	}
}

export async function shutdownTelemetry(): Promise<void> {
	if (client) {
		await client.shutdown();
		client = null;
	}
}
