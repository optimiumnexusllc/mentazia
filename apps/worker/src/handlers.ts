import * as Sentry from "@sentry/node";
import { getDeploymentFeatures } from "@workspace/deployment";
import { CLIENT_REPORTS_QUEUE } from "@workspace/deployment/client-reports";
import { WEEKLY_DIGEST_QUEUE } from "@workspace/deployment/digest";
import type { OnboardingSuggestion } from "@workspace/lib/onboarding";
import { PROCESS_PROMPT_QUEUE } from "@workspace/lib/queues/prompt-jobs";
import { GENERATE_REPORT_QUEUE } from "@workspace/lib/queues/report-jobs";
import { REFRESH_ROLLUPS_QUEUE, ROLLUP_CATCH_UP_QUEUE } from "@workspace/lib/rollups/constants";
import type { Job, PgBoss } from "pg-boss";
import { AGENT_FEEDS_QUEUE, type AgentFeedsData, agentFeedsJob } from "./jobs/agent-feeds";
import { AI_BOTS_QUEUE, type AiBotsData, aiBotsJob } from "./jobs/ai-bots";
import { type AnalyzeBrandData, analyzeBrandJob } from "./jobs/analyze-brand";
import { BAROMETER_QUEUE, type BarometerData, barometerEnabled, barometerJob } from "./jobs/barometer";
import {
	BILLING_BACKFILL_QUEUE,
	BILLING_WATCH_QUEUE,
	type BillingBackfillData,
	type BillingWatchData,
	billingBackfillEnabled,
	billingBackfillJob,
	billingWatchEnabled,
	billingWatchJob,
} from "./jobs/billing-watch";
import { type ClientReportsData, clientReportsEnabled, clientReportsJob } from "./jobs/client-reports";
import { CONTENT_DEMAND_QUEUE, type ContentDemandData, contentDemandJob } from "./jobs/content-demand";
import { DEMAND_QUEUE, demandJob } from "./jobs/demand";
import { DERIVE_RUNS_QUEUE, type DeriveRunsData, deriveRunsJob } from "./jobs/derive-runs";
import { DERIVE_SHOPPING_QUEUE, type DeriveShoppingData, deriveShoppingJob } from "./jobs/derive-shopping";
import { EDGE_REFRESH_QUEUE, type EdgeRefreshData, edgeRefreshJob } from "./jobs/edge-refresh";
import { type GenerateReportData, generateReportJob } from "./jobs/generate-report";
import {
	INTEGRATION_CHECKS_QUEUE,
	type IntegrationChecksData,
	integrationChecksEnabled,
	integrationChecksJob,
} from "./jobs/integration-checks";
import {
	LAB_ALERTS_QUEUE,
	LAB_SIMULATION_QUEUE,
	type LabAlertsData,
	type LabSimulationData,
	labAlertsJob,
	labSimulationJob,
} from "./jobs/lab";
import { MOBILE_MONEY_QUEUE, type MobileMoneyJobData, mobileMoneyJob } from "./jobs/mobile-money";
import {
	PORTFOLIO_WEBHOOKS_QUEUE,
	type PortfolioWebhooksData,
	PROSPECT_AUDIT_QUEUE,
	type ProspectAuditData,
	portfolioWebhooksJob,
	prospectAuditJob,
} from "./jobs/portfolio";
import { type ProcessPromptData, processPromptJob } from "./jobs/process-prompt";
import { type RefreshRollupsData, refreshRollupsJob } from "./jobs/refresh-rollups";
import {
	REPROCESS_QUEUE,
	REQUEST_REPROCESSES_QUEUE,
	type ReprocessData,
	reprocessJob,
	requestReprocessesJob,
} from "./jobs/reprocess";
import {
	REVENUE_NIGHTLY_QUEUE,
	REVENUE_REPORTS_QUEUE,
	type RevenueJobData,
	revenueNightlyJob,
	revenueReportsEnabled,
	revenueReportsJob,
} from "./jobs/revenue";
import { type RollupCatchUpData, rollupCatchUpJob } from "./jobs/rollup-catch-up";
import { MAINTENANCE_CRON, type ScheduleMaintenanceData, scheduleMaintenanceJob } from "./jobs/schedule-maintenance";
import {
	SEARCH_ENGINES_QUEUE,
	type SearchEnginesData,
	searchEnginesEnabled,
	searchEnginesJob,
} from "./jobs/search-engines";
import { SECURITY_MAINTENANCE_QUEUE, type SecurityMaintenanceData, securityMaintenanceJob } from "./jobs/security";
import { type SuggestPromptsData, type SuggestPromptsResult, suggestPromptsJob } from "./jobs/suggest-prompts";
import { type SyncAuth0MembershipsData, syncAuth0MembershipsJob } from "./jobs/sync-auth0-memberships";
import { VERIFY_FACTS_QUEUE, type VerifyFactsData, verifyFactsJob } from "./jobs/verify-facts";
import { type WeeklyDigestData, weeklyDigestEnabled, weeklyDigestJob } from "./jobs/weekly-digest";
import { mentionAnalyzer } from "./mention-judge";
import { JOB_SAMPLE_RATE_ATTRIBUTE, JOB_SPAN_OP, JOB_TRACE_RATE } from "./tracing";

interface JobTracing {
	sampleRate?: number;
	/** Checks in with a Sentry cron monitor on every run, so a worker that stops running jobs raises an issue. */
	monitor?: { slug: string; config: NonNullable<Parameters<typeof Sentry.withMonitor>[2]> };
}

/** Passes the handler's return value through: pg-boss stores it as the job output. */
function withSentry<T, R>(
	queueName: string,
	handler: (jobs: Job<T>[]) => Promise<R>,
	{ sampleRate = JOB_TRACE_RATE.routine, monitor }: JobTracing = {},
): (jobs: Job<T>[]) => Promise<R> {
	const run = (jobs: Job<T>[]) =>
		Sentry.withIsolationScope((scope) => {
			scope.setTag("queue", queueName);
			return Sentry.startNewTrace(() =>
				Sentry.startSpan(
					{
						name: queueName,
						op: JOB_SPAN_OP,
						forceTransaction: true,
						attributes: {
							"messaging.system": "pg-boss",
							"messaging.destination.name": queueName,
							"messaging.message.id": jobs[0]?.id,
							"messaging.message.retry.count": jobs[0]?.retryCount,
							"messaging.batch.message_count": jobs.length,
							[JOB_SAMPLE_RATE_ATTRIBUTE]: sampleRate,
						},
					},
					async () => {
						try {
							return await handler(jobs);
						} catch (error) {
							Sentry.captureException(error);
							throw error;
						}
					},
				),
			);
		});

	if (!monitor) return run;
	return (jobs) => Sentry.withMonitor(monitor.slug, () => run(jobs), monitor.config);
}

// Maintenance runs every five minutes whatever else is queued, so a missed check-in means the worker is down.
const MAINTENANCE_MONITOR = {
	slug: "worker-schedule-maintenance",
	config: {
		schedule: { type: "crontab", value: MAINTENANCE_CRON },
		timezone: "UTC",
		checkinMargin: 5,
		maxRuntime: 10,
		failureIssueThreshold: 2,
		recoveryThreshold: 1,
		isolateTrace: true,
	},
} satisfies JobTracing["monitor"];

export async function registerHandlers(boss: PgBoss): Promise<void> {
	await boss.work<ProcessPromptData>(
		PROCESS_PROMPT_QUEUE,
		{ localConcurrency: 10 },
		withSentry(PROCESS_PROMPT_QUEUE, processPromptJob),
	);
	console.log(`Registered handler: ${PROCESS_PROMPT_QUEUE}`);

	if (getDeploymentFeatures().reportGeneration) {
		await boss.work<GenerateReportData>(
			GENERATE_REPORT_QUEUE,
			{ localConcurrency: 2 },
			withSentry(GENERATE_REPORT_QUEUE, generateReportJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log("Registered handler: generate-report");
	}

	// batchSize: 1 keeps the returned suggestion mapped 1:1 to a single job's
	// output, which the web app reads back via getJobById.
	await boss.work<AnalyzeBrandData, OnboardingSuggestion>(
		"analyze-brand",
		{ batchSize: 1, localConcurrency: 2 },
		withSentry("analyze-brand", analyzeBrandJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log("Registered handler: analyze-brand");

	await boss.work<SuggestPromptsData, SuggestPromptsResult>(
		"suggest-prompts",
		{ batchSize: 1, localConcurrency: 2 },
		withSentry("suggest-prompts", suggestPromptsJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log("Registered handler: suggest-prompts");

	await boss.work<ScheduleMaintenanceData>(
		"schedule-maintenance",
		{ localConcurrency: 1 },
		withSentry("schedule-maintenance", scheduleMaintenanceJob, {
			sampleRate: JOB_TRACE_RATE.cron,
			// A development worker comes and goes, and each stop would read as an outage.
			monitor: process.env.NODE_ENV === "production" ? MAINTENANCE_MONITOR : undefined,
		}),
	);
	console.log("Registered handler: schedule-maintenance");

	// One chunk per job, so each retries on its own.
	await boss.work<DeriveRunsData>(
		DERIVE_RUNS_QUEUE,
		{ batchSize: 1, localConcurrency: mentionAnalyzer().concurrency },
		withSentry(DERIVE_RUNS_QUEUE, deriveRunsJob),
	);
	console.log(`Registered handler: ${DERIVE_RUNS_QUEUE}`);

	await boss.work<VerifyFactsData>(
		VERIFY_FACTS_QUEUE,
		{ localConcurrency: 2 },
		withSentry(VERIFY_FACTS_QUEUE, verifyFactsJob),
	);
	console.log(`Registered handler: ${VERIFY_FACTS_QUEUE}`);

	await boss.work<ReprocessData>(REPROCESS_QUEUE, { localConcurrency: 1 }, withSentry(REPROCESS_QUEUE, reprocessJob));
	console.log(`Registered handler: ${REPROCESS_QUEUE}`);
	await boss.work(
		REQUEST_REPROCESSES_QUEUE,
		withSentry(REQUEST_REPROCESSES_QUEUE, requestReprocessesJob, { sampleRate: JOB_TRACE_RATE.cron }),
	);
	console.log(`Registered handler: ${REQUEST_REPROCESSES_QUEUE}`);

	if (process.env.DEPLOYMENT_MODE === "whitelabel") {
		await boss.work<SyncAuth0MembershipsData>(
			"sync-auth0-memberships",
			{ localConcurrency: 1 },
			withSentry("sync-auth0-memberships", syncAuth0MembershipsJob, { sampleRate: JOB_TRACE_RATE.cron }),
		);
		console.log("Registered handler: sync-auth0-memberships");
	}

	await boss.work<RefreshRollupsData>(
		REFRESH_ROLLUPS_QUEUE,
		{ localConcurrency: 1 },
		withSentry(REFRESH_ROLLUPS_QUEUE, refreshRollupsJob, { sampleRate: JOB_TRACE_RATE.cron }),
	);
	console.log(`Registered handler: ${REFRESH_ROLLUPS_QUEUE}`);

	await boss.work<RollupCatchUpData>(
		ROLLUP_CATCH_UP_QUEUE,
		{ localConcurrency: 1 },
		withSentry(ROLLUP_CATCH_UP_QUEUE, rollupCatchUpJob),
	);
	console.log(`Registered handler: ${ROLLUP_CATCH_UP_QUEUE}`);

	if (weeklyDigestEnabled()) {
		await boss.work<WeeklyDigestData>(
			WEEKLY_DIGEST_QUEUE,
			{ localConcurrency: 1 },
			withSentry(WEEKLY_DIGEST_QUEUE, weeklyDigestJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${WEEKLY_DIGEST_QUEUE}`);
	}

	await boss.work<LabSimulationData>(
		LAB_SIMULATION_QUEUE,
		{ batchSize: 1, localConcurrency: 2 },
		withSentry(LAB_SIMULATION_QUEUE, labSimulationJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log(`Registered handler: ${LAB_SIMULATION_QUEUE}`);
	await boss.work<LabAlertsData>(
		LAB_ALERTS_QUEUE,
		{ localConcurrency: 1 },
		withSentry(LAB_ALERTS_QUEUE, labAlertsJob, { sampleRate: JOB_TRACE_RATE.cron }),
	);
	console.log(`Registered handler: ${LAB_ALERTS_QUEUE}`);

	await boss.work<ProspectAuditData>(
		PROSPECT_AUDIT_QUEUE,
		{ batchSize: 1, localConcurrency: 2 },
		withSentry(PROSPECT_AUDIT_QUEUE, prospectAuditJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log(`Registered handler: ${PROSPECT_AUDIT_QUEUE}`);
	await boss.work<PortfolioWebhooksData>(
		PORTFOLIO_WEBHOOKS_QUEUE,
		{ localConcurrency: 1 },
		withSentry(PORTFOLIO_WEBHOOKS_QUEUE, portfolioWebhooksJob, { sampleRate: JOB_TRACE_RATE.cron }),
	);
	console.log(`Registered handler: ${PORTFOLIO_WEBHOOKS_QUEUE}`);

	await boss.work<DeriveShoppingData>(
		DERIVE_SHOPPING_QUEUE,
		{ localConcurrency: 1 },
		withSentry(DERIVE_SHOPPING_QUEUE, deriveShoppingJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log(`Registered handler: ${DERIVE_SHOPPING_QUEUE}`);
	await boss.work<AgentFeedsData>(
		AGENT_FEEDS_QUEUE,
		{ localConcurrency: 1 },
		withSentry(AGENT_FEEDS_QUEUE, agentFeedsJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log(`Registered handler: ${AGENT_FEEDS_QUEUE}`);
	await boss.work<EdgeRefreshData>(
		EDGE_REFRESH_QUEUE,
		{ localConcurrency: 1 },
		withSentry(EDGE_REFRESH_QUEUE, edgeRefreshJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log(`Registered handler: ${EDGE_REFRESH_QUEUE}`);
	await boss.work<SecurityMaintenanceData>(
		SECURITY_MAINTENANCE_QUEUE,
		{ localConcurrency: 1 },
		withSentry(SECURITY_MAINTENANCE_QUEUE, securityMaintenanceJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log(`Registered handler: ${SECURITY_MAINTENANCE_QUEUE}`);
	if (barometerEnabled()) {
		await boss.work<BarometerData>(
			BAROMETER_QUEUE,
			{ localConcurrency: 1 },
			withSentry(BAROMETER_QUEUE, barometerJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${BAROMETER_QUEUE}`);
	}
	await boss.work<MobileMoneyJobData>(
		MOBILE_MONEY_QUEUE,
		{ localConcurrency: 1 },
		withSentry(MOBILE_MONEY_QUEUE, mobileMoneyJob, { sampleRate: JOB_TRACE_RATE.rare }),
	);
	console.log(`Registered handler: ${MOBILE_MONEY_QUEUE}`);
	if (integrationChecksEnabled()) {
		await boss.work<IntegrationChecksData>(
			INTEGRATION_CHECKS_QUEUE,
			{ localConcurrency: 1 },
			withSentry(INTEGRATION_CHECKS_QUEUE, integrationChecksJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${INTEGRATION_CHECKS_QUEUE}`);
	}
	if (billingWatchEnabled()) {
		await boss.work<BillingWatchData>(
			BILLING_WATCH_QUEUE,
			{ localConcurrency: 1 },
			withSentry(BILLING_WATCH_QUEUE, billingWatchJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${BILLING_WATCH_QUEUE}`);
	}
	if (billingBackfillEnabled()) {
		await boss.work<BillingBackfillData>(
			BILLING_BACKFILL_QUEUE,
			{ localConcurrency: 1 },
			withSentry(BILLING_BACKFILL_QUEUE, billingBackfillJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${BILLING_BACKFILL_QUEUE}`);
	}
	if (clientReportsEnabled()) {
		await boss.work<ClientReportsData>(
			CLIENT_REPORTS_QUEUE,
			{ localConcurrency: 1 },
			withSentry(CLIENT_REPORTS_QUEUE, clientReportsJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${CLIENT_REPORTS_QUEUE}`);
	}

	if (searchEnginesEnabled()) {
		await boss.work<SearchEnginesData>(
			SEARCH_ENGINES_QUEUE,
			{ localConcurrency: 1 },
			withSentry(SEARCH_ENGINES_QUEUE, searchEnginesJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${SEARCH_ENGINES_QUEUE}`);
		await boss.work<ContentDemandData>(
			CONTENT_DEMAND_QUEUE,
			{ localConcurrency: 1 },
			withSentry(CONTENT_DEMAND_QUEUE, contentDemandJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${CONTENT_DEMAND_QUEUE}`);
		await boss.work(
			DEMAND_QUEUE,
			{ localConcurrency: 1 },
			withSentry(DEMAND_QUEUE, demandJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${DEMAND_QUEUE}`);
	}

	if (revenueReportsEnabled()) {
		await boss.work<RevenueJobData>(
			REVENUE_REPORTS_QUEUE,
			{ localConcurrency: 1 },
			withSentry(REVENUE_REPORTS_QUEUE, revenueReportsJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${REVENUE_REPORTS_QUEUE}`);
	}

	if (searchEnginesEnabled()) {
		await boss.work<RevenueJobData>(
			REVENUE_NIGHTLY_QUEUE,
			{ localConcurrency: 1 },
			withSentry(REVENUE_NIGHTLY_QUEUE, revenueNightlyJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${REVENUE_NIGHTLY_QUEUE}`);
		await boss.work<AiBotsData>(
			AI_BOTS_QUEUE,
			{ localConcurrency: 1 },
			withSentry(AI_BOTS_QUEUE, aiBotsJob, { sampleRate: JOB_TRACE_RATE.rare }),
		);
		console.log(`Registered handler: ${AI_BOTS_QUEUE}`);
	}
}
