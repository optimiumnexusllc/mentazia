import { sendEmail } from "@workspace/deployment/email";
import { runSecurityMaintenance } from "@workspace/deployment/security-email";
import { purgeExpiredData } from "@workspace/lib/retention";
import { purgeAuditLeads } from "@workspace/lib/site-audit/leads";
import type { Job } from "pg-boss";

export const SECURITY_MAINTENANCE_QUEUE = "security-maintenance";
/** Daily, early enough that an expiry reminder is read on the day it is sent; also purges expired data. */
export const SECURITY_MAINTENANCE_CRON = "17 5 * * *";

export interface SecurityMaintenanceData {
	source?: "scheduled" | "manual";
}

export async function securityMaintenanceJob(_jobs: Job<SecurityMaintenanceData>[]) {
	const canEmail = Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
	const result = await runSecurityMaintenance({ send: canEmail ? sendEmail : undefined });
	const leadsPurged = await purgeAuditLeads();
	console.log(
		`[security] ${result.reminded} API key expiry reminder(s) sent, ${result.purged} old event(s) purged, ${leadsPurged} free-tool lead(s) past retention deleted`,
	);
	const retention = await purgeExpiredData();
	console.log(`[retention] purged ${JSON.stringify(retention)}`);
	return { ...result, leadsPurged, retention };
}
