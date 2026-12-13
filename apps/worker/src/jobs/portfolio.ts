import { parseScrapeTargets } from "@workspace/config/scrape-targets";
import { analyzeBrand } from "@workspace/lib/onboarding";
import { failStaleProspects, PROSPECT_AUDIT_QUEUE, runProspectAudit } from "@workspace/lib/portfolio/prospects";
import { deliverDue, organizationsWithWebhooks, scanOrganization } from "@workspace/lib/portfolio/webhooks";
import { getProvider } from "@workspace/lib/providers";
import type { Job } from "pg-boss";
import { mentionAnalyzer } from "../mention-judge";

export { PROSPECT_AUDIT_QUEUE };
export const PORTFOLIO_WEBHOOKS_QUEUE = "portfolio-webhooks";
/** Every five minutes: new events are found and due deliveries, retries included, are sent; stuck pitch audits are released. */
export const PORTFOLIO_WEBHOOKS_CRON = "*/5 * * * *";

export interface ProspectAuditData {
	prospectId: string;
}

export interface PortfolioWebhooksData {
	source?: "scheduled" | "manual";
}

/** Run by every audit and by the five-minute cron, so a lost job or dead worker doesn't wait for the next audit. */
async function sweepStaleProspects(): Promise<void> {
	const stale = await failStaleProspects().catch((error) => {
		console.error("[prospects] stale sweep failed:", error);
		return 0;
	});
	if (stale > 0) console.log(`[prospects] ${stale} stuck audit(s) marked failed`);
}

export async function prospectAuditJob(jobs: Job<ProspectAuditData>[]): Promise<void> {
	await sweepStaleProspects();
	for (const job of jobs) {
		const outcome = await runProspectAudit(job.data.prospectId, {
			analyzer: mentionAnalyzer(),
			scrapeTargets: parseScrapeTargets(process.env.SCRAPE_TARGETS),
			getProvider,
			analyzeBrand,
		});
		console.log(`[prospects] audit ${job.data.prospectId}: ${outcome}`);
	}
}

export async function portfolioWebhooksJob(
	_jobs: Job<PortfolioWebhooksData>[],
): Promise<{ events: number; sent: number; failed: number }> {
	await sweepStaleProspects();
	const organizations = await organizationsWithWebhooks();
	const counts = await Promise.all(
		organizations.map((organizationId) =>
			scanOrganization(organizationId).catch((error) => {
				console.error(`[webhooks] scan failed for organization ${organizationId}:`, error);
				return 0;
			}),
		),
	);
	const events = counts.reduce((total, count) => total + count, 0);
	const { sent, failed } = await deliverDue();
	if (events + sent + failed > 0) console.log(`[webhooks] ${events} new event(s), ${sent} sent, ${failed} failed`);
	return { events, sent, failed };
}
