import fs from "node:fs/promises";
import path from "node:path";
import { parse } from "dotenv";
import { PostHog } from "posthog-node";

const DEFAULT_POSTHOG_HOST = "https://eu.i.posthog.com";
const POSTHOG_HOST = /^https:\/\/([a-z0-9-]+\.)*posthog\.com\/?$/;

function envDisabled(): boolean {
	return Boolean(process.env.DISABLE_TELEMETRY);
}

async function readEnvKey(configDir: string, key: string): Promise<string | undefined> {
	try {
		const contents = await fs.readFile(path.join(configDir, ".env"), "utf8");
		return parse(contents)[key];
	} catch {
		return undefined;
	}
}

async function isTelemetryDisabled(configDir: string): Promise<boolean> {
	if (envDisabled()) return true;
	return Boolean(await readEnvKey(configDir, "DISABLE_TELEMETRY"));
}

export async function trackCliEvent(
	configDir: string,
	eventName: string,
	properties?: Record<string, string | number | boolean | undefined>,
	personProperties?: Record<string, string | number | boolean | undefined>,
): Promise<void> {
	if (await isTelemetryDisabled(configDir)) return;
	// Only to the deployment's own PostHog project, the one its web app reports to.
	const key = await readEnvKey(configDir, "VITE_POSTHOG_KEY");
	const distinctId = await readEnvKey(configDir, "DEPLOYMENT_ID");
	if (!key || !distinctId) return;
	const host = (await readEnvKey(configDir, "VITE_POSTHOG_HOST"))?.trim() ?? "";

	try {
		const client = new PostHog(key, {
			host: POSTHOG_HOST.test(host) ? host.replace(/\/$/, "") : DEFAULT_POSTHOG_HOST,
		});
		client.capture({
			distinctId,
			event: eventName,
			properties: {
				...properties,
				...(personProperties ? { $set: personProperties } : {}),
			},
		});
		await client.shutdown();
	} catch {
		// Telemetry never blocks the CLI.
	}
}
