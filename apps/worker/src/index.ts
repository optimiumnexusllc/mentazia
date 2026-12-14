import * as Sentry from "@sentry/node";
import { assertRequiredEnv } from "@workspace/config/env";
import { parseScrapeTargets } from "@workspace/config/scrape-targets";
import { getDeploymentFeatures } from "@workspace/deployment";
import { CLIENT_REPORTS_CRON, CLIENT_REPORTS_QUEUE } from "@workspace/deployment/client-reports";
import { WEEKLY_DIGEST_CRON, WEEKLY_DIGEST_QUEUE } from "@workspace/deployment/digest";
import { db } from "@workspace/lib/db/db";
import { getProvider, validateScrapeTargets } from "@workspace/lib/providers";
import { PROCESS_PROMPT_QUEUE, PROMPT_JOB_OPTIONS } from "@workspace/lib/queues/prompt-jobs";
import { GENERATE_REPORT_QUEUE, REPORT_JOB_OPTIONS } from "@workspace/lib/queues/report-jobs";
import { REFRESH_ROLLUPS_QUEUE, ROLLUP_CATCH_UP_QUEUE } from "@workspace/lib/rollups/constants";
import { startCredentialRefresh } from "@workspace/lib/secrets";
import type { PgBoss } from "pg-boss";
import { startBackfills } from "./backfills";
import { getBoss } from "./boss";
import { registerHandlers } from "./handlers";
import { AGENT_FEEDS_CRON, AGENT_FEEDS_QUEUE } from "./jobs/agent-feeds";
import { AI_BOTS_CRON, AI_BOTS_QUEUE } from "./jobs/ai-bots";
import { BAROMETER_CRON, BAROMETER_QUEUE, barometerEnabled } from "./jobs/barometer";
import {
	BILLING_BACKFILL_QUEUE,
	BILLING_WATCH_CRON,
	BILLING_WATCH_QUEUE,
	billingWatchEnabled,
} from "./jobs/billing-watch";
import { clientReportsEnabled } from "./jobs/client-reports";
import { CONTENT_DEMAND_CRON, CONTENT_DEMAND_QUEUE } from "./jobs/content-demand";
import { DEMAND_CRON, DEMAND_QUEUE } from "./jobs/demand";
import { DERIVE_RUNS_QUEUE, DERIVE_RUNS_QUEUE_OPTIONS, reprocessDays, requestUnjudgedRuns } from "./jobs/derive-runs";
import { DERIVE_SHOPPING_CRON, DERIVE_SHOPPING_QUEUE } from "./jobs/derive-shopping";
import { EDGE_REFRESH_CRON, EDGE_REFRESH_QUEUE } from "./jobs/edge-refresh";
import { INTEGRATION_CHECKS_CRON, INTEGRATION_CHECKS_QUEUE, integrationChecksEnabled } from "./jobs/integration-checks";
import { LAB_ALERTS_CRON, LAB_ALERTS_QUEUE, LAB_SIMULATION_QUEUE } from "./jobs/lab";
import { MOBILE_MONEY_CRON, MOBILE_MONEY_QUEUE } from "./jobs/mobile-money";
import { PORTFOLIO_WEBHOOKS_CRON, PORTFOLIO_WEBHOOKS_QUEUE, PROSPECT_AUDIT_QUEUE } from "./jobs/portfolio";
import {
	adoptCurrentStamps,
	REPROCESS_QUEUE,
	REQUEST_REPROCESSES_QUEUE,
	requestStaleReprocesses,
} from "./jobs/reprocess";
import {
	REVENUE_NIGHTLY_CRON,
	REVENUE_NIGHTLY_QUEUE,
	REVENUE_REPORTS_CRON,
	REVENUE_REPORTS_QUEUE,
	revenueReportsEnabled,
} from "./jobs/revenue";
import { MAINTENANCE_CRON } from "./jobs/schedule-maintenance";
import { SEARCH_ENGINES_CRON, SEARCH_ENGINES_QUEUE, searchEnginesEnabled } from "./jobs/search-engines";
import { SECURITY_MAINTENANCE_CRON, SECURITY_MAINTENANCE_QUEUE } from "./jobs/security";
import { VERIFY_FACTS_QUEUE, VERIFY_FACTS_QUEUE_OPTIONS } from "./jobs/verify-facts";
import { weeklyDigestEnabled } from "./jobs/weekly-digest";
import { configureMentionAnalyzer, mentionAnalyzer } from "./mention-judge";
import { initializePipeline } from "./rollups-startup";
import { shutdownTelemetry } from "./telemetry";

/** createQueue leaves an existing queue's policy alone, so a changed policy needs updateQueue too. */
async function createOrUpdateQueue(
	boss: PgBoss,
	name: string,
	options: Parameters<PgBoss["createQueue"]>[1] & Parameters<PgBoss["updateQueue"]>[1],
) {
	await boss.createQueue(name, options);
	await boss.updateQueue(name, options);
}

/** Schedules a job the instance can switch off, and removes its schedule when it is off. */
async function scheduleIf(boss: PgBoss, enabled: boolean, queue: string, cron: string): Promise<void> {
	if (enabled) await boss.schedule(queue, cron, { source: "scheduled" }, { tz: "UTC" });
	else await boss.unschedule(queue).catch(() => undefined);
}

async function main() {
	console.log("Starting pg-boss worker...");
	assertRequiredEnv();
	const boss = getBoss();

	// Awaited so a stored credential counts toward the validation below.
	await startCredentialRefresh();

	// Fail fast on misconfigured SCRAPE_TARGETS — surfaces unknown providers,
	// missing API keys, and per-provider target errors before any job runs.
	validateScrapeTargets(parseScrapeTargets(process.env.SCRAPE_TARGETS), getProvider);
	console.log("SCRAPE_TARGETS validated");
	reprocessDays();

	// Before anything stamps runs or brands: the stamp names the judge.
	const { judgeVersion } = configureMentionAnalyzer();
	console.log(`Judging mentions with ${judgeVersion}`);

	boss.on("error", (error) => {
		console.error("pg-boss error:", error);
		Sentry.withScope((scope) => {
			scope.setTag("source", "pg-boss-internal");
			Sentry.captureException(error);
		});
	});

	await boss.start();
	console.log("pg-boss started");

	// Queue defaults too, so a job sent without them is never retried into a second fan-out.
	await createOrUpdateQueue(boss, PROCESS_PROMPT_QUEUE, PROMPT_JOB_OPTIONS);
	if (getDeploymentFeatures().reportGeneration) {
		await createOrUpdateQueue(boss, GENERATE_REPORT_QUEUE, REPORT_JOB_OPTIONS);
	}
	await boss.createQueue("analyze-brand", {
		retryLimit: 1,
		retryDelay: 10,
		retryBackoff: false,
		expireInSeconds: 60 * 15, // 15 minute timeout for onboarding brand analysis
	});
	await boss.createQueue("suggest-prompts", {
		retryLimit: 1,
		retryDelay: 10,
		retryBackoff: false,
		expireInSeconds: 60 * 15,
	});
	await boss.createQueue("schedule-maintenance", {
		retryLimit: 3,
		retryDelay: 300, // 5 minutes between retries
		retryBackoff: true,
		expireInSeconds: 60 * 30, // 30 minute timeout
	});
	if (process.env.DEPLOYMENT_MODE === "whitelabel") {
		await boss.createQueue("sync-auth0-memberships", {
			retryLimit: 3,
			retryDelay: 60,
			retryBackoff: true,
			expireInSeconds: 60 * 10,
		});
	}
	await boss.createQueue(REFRESH_ROLLUPS_QUEUE, {
		retryLimit: 2,
		retryDelay: 30,
		retryBackoff: true,
		expireInSeconds: 60 * 5,
	});
	await boss.createQueue(ROLLUP_CATCH_UP_QUEUE, {
		retryLimit: 5,
		retryDelay: 60,
		retryBackoff: true,
		// A full mark scans all of prompt_runs once.
		expireInSeconds: 60 * 60,
	});
	await boss.createQueue(DERIVE_RUNS_QUEUE, DERIVE_RUNS_QUEUE_OPTIONS);
	await boss.createQueue(VERIFY_FACTS_QUEUE, VERIFY_FACTS_QUEUE_OPTIONS);
	await boss.createQueue(REPROCESS_QUEUE, {
		policy: "stately",
		retryLimit: 2,
		retryDelay: 60,
		retryBackoff: true,
		expireInSeconds: 60 * 10,
	});
	await boss.createQueue(REQUEST_REPROCESSES_QUEUE, {
		retryLimit: 0,
		expireInSeconds: 60 * 2,
	});
	if (weeklyDigestEnabled()) {
		// No retries: a partial run already marked who got theirs, and a retry an hour later is no longer "Monday morning".
		await createOrUpdateQueue(boss, WEEKLY_DIGEST_QUEUE, { retryLimit: 0, expireInSeconds: 60 * 60 });
	}
	if (revenueReportsEnabled()) {
		// No retries: the next hourly run picks up any brand whose month is not marked as sent.
		await createOrUpdateQueue(boss, REVENUE_REPORTS_QUEUE, { retryLimit: 0, expireInSeconds: 60 * 30 });
	}
	if (clientReportsEnabled()) {
		// No retries: claimed schedules already moved to their next date, and the history shows any failure.
		await createOrUpdateQueue(boss, CLIENT_REPORTS_QUEUE, { retryLimit: 0, expireInSeconds: 60 * 30 });
	}
	if (searchEnginesEnabled()) {
		// One run a night; a retry an hour later is fine, the sync skips brands already done.
		await createOrUpdateQueue(boss, SEARCH_ENGINES_QUEUE, {
			retryLimit: 1,
			retryDelay: 3600,
			// Index coverage inspects up to 500 pages per brand: leave room for many brands.
			expireInSeconds: 60 * 60 * 6,
		});
		await createOrUpdateQueue(boss, AI_BOTS_QUEUE, { retryLimit: 1, retryDelay: 3600, expireInSeconds: 60 * 60 * 2 });
		// GA4 replaces its window on each run, so a retry an hour later is harmless.
		await createOrUpdateQueue(boss, REVENUE_NIGHTLY_QUEUE, {
			retryLimit: 1,
			retryDelay: 3600,
			expireInSeconds: 60 * 60 * 2,
		});
		await createOrUpdateQueue(boss, CONTENT_DEMAND_QUEUE, {
			retryLimit: 1,
			retryDelay: 3600,
			expireInSeconds: 60 * 60 * 2,
		});
		// A retry an hour later only redoes brands still due; paid answers are cached.
		await createOrUpdateQueue(boss, DEMAND_QUEUE, { retryLimit: 1, retryDelay: 3600, expireInSeconds: 60 * 60 * 4 });
	}
	// No retries: a failed test gives its allowance back and says so; the client reruns it.
	await createOrUpdateQueue(boss, LAB_SIMULATION_QUEUE, { retryLimit: 0, expireInSeconds: 60 * 20 });
	// Dedupe keys make a rerun harmless; the next hour's pass picks up whatever this one missed.
	await createOrUpdateQueue(boss, LAB_ALERTS_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 60 * 30 });
	// A failed audit gives its slot back and says so; the agency starts a new one.
	await createOrUpdateQueue(boss, PROSPECT_AUDIT_QUEUE, { retryLimit: 0, expireInSeconds: 60 * 60 });
	// Dedupe keys and delivery leases make a rerun harmless; the next pass picks up the rest.
	await createOrUpdateQueue(boss, PORTFOLIO_WEBHOOKS_QUEUE, {
		policy: "stately",
		retryLimit: 0,
		expireInSeconds: 60 * 10,
	});
	// A pass that dies is redone by the next one: rows are written only for answers read.
	await boss.createQueue(DERIVE_SHOPPING_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 60 * 30 });
	// A failed brand keeps yesterday's feed and is retried the next night.
	await boss.createQueue(AGENT_FEEDS_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 60 * 60 * 2 });
	// A page that fails keeps its served version and is read again the next night.
	await boss.createQueue(EDGE_REFRESH_QUEUE, { retryLimit: 0, expireInSeconds: 60 * 60 * 2 });
	// Reminders are marked once sent, so a rerun never repeats one.
	await boss.createQueue(SECURITY_MAINTENANCE_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 60 * 10 });
	await boss.createQueue(BAROMETER_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 60 * 60 * 3 });
	await boss.createQueue(INTEGRATION_CHECKS_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 60 * 10 });
	await boss.createQueue(BILLING_WATCH_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 60 * 5 });
	// The next pass, ten minutes later, redoes whatever this one missed; claims keep e-mails from repeating.
	await boss.createQueue(MOBILE_MONEY_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 60 * 9 });
	// A failed catch-up is recorded on its run and started again by hand; reading 30 days can take minutes.
	await boss.createQueue(BILLING_BACKFILL_QUEUE, { retryLimit: 0, expireInSeconds: 60 * 30 });
	console.log("Queues created");

	await boss.schedule("schedule-maintenance", MAINTENANCE_CRON, { source: "scheduled" }, { tz: "UTC" });
	console.log("Scheduled maintenance job (every 5 minutes)");

	if (weeklyDigestEnabled()) {
		await boss.schedule(WEEKLY_DIGEST_QUEUE, WEEKLY_DIGEST_CRON, { source: "scheduled" }, { tz: "UTC" });
		console.log("Scheduled weekly digest (Mondays 06:40 UTC)");
	} else {
		await boss.unschedule(WEEKLY_DIGEST_QUEUE).catch(() => undefined);
		console.log("Weekly digest off (needs RESEND_API_KEY and RESEND_FROM_EMAIL)");
	}

	if (clientReportsEnabled()) {
		await boss.schedule(CLIENT_REPORTS_QUEUE, CLIENT_REPORTS_CRON, { source: "scheduled" }, { tz: "UTC" });
		console.log("Scheduled client reports (hourly)");
	} else {
		await boss.unschedule(CLIENT_REPORTS_QUEUE).catch(() => undefined);
	}

	if (revenueReportsEnabled()) {
		await boss.schedule(REVENUE_REPORTS_QUEUE, REVENUE_REPORTS_CRON, { source: "scheduled" }, { tz: "UTC" });
		console.log("Scheduled monthly AI revenue reports (hourly, days 1-3)");
	} else {
		await boss.unschedule(REVENUE_REPORTS_QUEUE).catch(() => undefined);
	}

	if (searchEnginesEnabled()) {
		await boss.schedule(REVENUE_NIGHTLY_QUEUE, REVENUE_NIGHTLY_CRON, { source: "scheduled" }, { tz: "UTC" });
		console.log("Scheduled AI revenue sync (nightly 04:53 UTC)");
		await boss.schedule(SEARCH_ENGINES_QUEUE, SEARCH_ENGINES_CRON, { source: "scheduled" }, { tz: "UTC" });
		console.log("Scheduled search-engines sync (nightly 02:23 UTC)");
		await boss.schedule(AI_BOTS_QUEUE, AI_BOTS_CRON, { source: "scheduled" }, { tz: "UTC" });
		console.log("Scheduled AI traffic purge and GA4 sync (nightly 03:41 UTC)");
		await boss.schedule(CONTENT_DEMAND_QUEUE, CONTENT_DEMAND_CRON, { source: "scheduled" }, { tz: "UTC" });
		console.log("Scheduled prompt demand refresh (daily 04:41 UTC, monthly per brand)");
		await boss.schedule(DEMAND_QUEUE, DEMAND_CRON, {}, { tz: "UTC" });
		console.log("Scheduled AI demand (daily 05:13 UTC: topics monthly, discovery weekly per brand)");
	}

	await boss.schedule(LAB_ALERTS_QUEUE, LAB_ALERTS_CRON, { source: "scheduled" }, { tz: "UTC" });
	console.log("Scheduled alert rules (hourly at :17)");

	await boss.schedule(PORTFOLIO_WEBHOOKS_QUEUE, PORTFOLIO_WEBHOOKS_CRON, { source: "scheduled" }, { tz: "UTC" });
	console.log("Scheduled organization webhooks (every 5 minutes)");

	await boss.schedule(DERIVE_SHOPPING_QUEUE, DERIVE_SHOPPING_CRON, { source: "scheduled" }, { tz: "UTC" });
	await boss.schedule(AGENT_FEEDS_QUEUE, AGENT_FEEDS_CRON, { source: "scheduled" }, { tz: "UTC" });
	await scheduleIf(boss, barometerEnabled(), BAROMETER_QUEUE, BAROMETER_CRON);
	await scheduleIf(boss, integrationChecksEnabled(), INTEGRATION_CHECKS_QUEUE, INTEGRATION_CHECKS_CRON);
	await scheduleIf(boss, billingWatchEnabled(), BILLING_WATCH_QUEUE, BILLING_WATCH_CRON);
	await boss.schedule(MOBILE_MONEY_QUEUE, MOBILE_MONEY_CRON, { source: "scheduled" }, { tz: "UTC" });
	console.log("Scheduled product feed refresh (nightly 04:17 UTC)");
	await boss.schedule(EDGE_REFRESH_QUEUE, EDGE_REFRESH_CRON, { source: "scheduled" }, { tz: "UTC" });
	await boss.schedule(SECURITY_MAINTENANCE_QUEUE, SECURITY_MAINTENANCE_CRON, { source: "scheduled" }, { tz: "UTC" });
	console.log("Scheduled Edge AI page refresh (nightly 03:41 UTC)");
	console.log("Scheduled AI shopping extraction (every 15 minutes)");

	if (process.env.DEPLOYMENT_MODE === "whitelabel") {
		await boss.schedule("sync-auth0-memberships", "*/15 * * * *", { source: "scheduled" }, { tz: "UTC" });
		console.log("Scheduled Auth0 membership sync (every 15 minutes)");
	}

	// Before any handler runs, so the stale pass never mistakes a brand that
	// predates stamping for one whose whole history needs replaying.
	const adopted = await adoptCurrentStamps();
	if (adopted > 0) console.log(`Adopted current analysis stamps for ${adopted} brands`);

	await boss.schedule(
		REQUEST_REPROCESSES_QUEUE,
		"* * * * *",
		{},
		{ tz: "UTC", singletonKey: REQUEST_REPROCESSES_QUEUE },
	);
	console.log("Scheduled request-reprocesses job (every minute)");

	await boss.schedule(
		REFRESH_ROLLUPS_QUEUE,
		"* * * * *",
		{ source: "scheduled" },
		{ tz: "UTC", singletonKey: REFRESH_ROLLUPS_QUEUE },
	);
	console.log("Scheduled refresh-rollups job (every minute)");

	await initializePipeline(boss);

	await registerHandlers(boss);
	console.log("All handlers registered, worker is ready");

	await requestUnjudgedRuns(db, boss, { days: 30, limit: 50_000 }).then(
		(unjudged) => unjudged > 0 && console.log(`Asked again to judge ${unjudged} runs`),
		(error) => Sentry.captureException(error),
	);
	await requestStaleReprocesses(db, boss, mentionAnalyzer(), { everyBrand: true }).catch((error) =>
		Sentry.captureException(error),
	);

	await startBackfills();
}

main().catch(async (error) => {
	Sentry.captureException(error);
	console.error("Failed to start worker:", error);
	await Sentry.flush(2000);
	process.exit(1);
});

async function shutDownGracefully(signal: NodeJS.Signals): Promise<void> {
	console.log(`Received ${signal}, shutting down gracefully...`);
	await getBoss().stop({ graceful: true, timeout: 30000 });
	await Promise.all([Sentry.flush(2000), shutdownTelemetry()]);
	console.log("Worker stopped");
	process.exit(0);
}

process.on("SIGTERM", shutDownGracefully);
process.on("SIGINT", shutDownGracefully);
