/**
 * The operator's integration bench, run with the production keys:
 *   pnpm --filter @workspace/deployment smoke [--provider <nom>] [--json] [--free]
 * or on the server: sudo ./deploy/mentazia.sh smoke
 */

import { resolve } from "node:path";
import { describeError, redact } from "@workspace/lib/proof";
import { allIntegrationChecks } from "../src/integration-checks";
import { runSmoke } from "../src/smoke/cli";

async function loadStoredCredentials(): Promise<void> {
	if (!process.env.DATABASE_URL) return;
	try {
		const { refreshCredentialOverlay } = await import("@workspace/lib/secrets");
		await refreshCredentialOverlay();
	} catch (error) {
		console.error(redact(`Identifiants enregistrés en base non lus : ${describeError(error)}`));
	}
}

/** Outside the containers the keys live in the repository's .env; variables already set win. */
function loadDotEnv(): void {
	try {
		process.loadEnvFile(resolve(import.meta.dirname, "../../../.env"));
	} catch {
		// No .env: the environment is all there is.
	}
}

async function main(): Promise<number> {
	loadDotEnv();
	await loadStoredCredentials();
	return runSmoke(
		process.argv.slice(2),
		{
			checks: allIntegrationChecks(),
			record: process.env.DATABASE_URL
				? async (report) => {
						const { recordRun } = await import("@workspace/lib/proof/store");
						await recordRun(report, "cli");
					}
				: undefined,
		},
		{
			out: (text) => process.stdout.write(`${text}\n`),
			err: (text) => process.stderr.write(`${text}\n`),
			color: process.stdout.isTTY === true && !process.env.NO_COLOR,
		},
	);
}

main()
	.then((code) => process.exit(code))
	.catch((error) => {
		console.error(redact(error instanceof Error ? error.message : String(error)));
		process.exit(1);
	});
