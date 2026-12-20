import { lt } from "drizzle-orm";
import { db } from "../db/db";
import { auditLeads } from "../db/schema";

/** How long the free tools keep a visitor's e-mail and result, as the privacy policy states. */
export const AUDIT_LEAD_RETENTION_MONTHS = 24;

export function auditLeadCutoff(now: Date, months = AUDIT_LEAD_RETENTION_MONTHS): Date {
	const cutoff = new Date(now);
	cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
	return cutoff;
}

/** Deletes the free audit's and AI check's leads older than the retention period; returns how many went. */
export async function purgeAuditLeads(now = new Date()): Promise<number> {
	const deleted = await db
		.delete(auditLeads)
		.where(lt(auditLeads.createdAt, auditLeadCutoff(now)))
		.returning({ id: auditLeads.id });
	return deleted.length;
}
