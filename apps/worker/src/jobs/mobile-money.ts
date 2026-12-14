import { type MobileMoneyMaintenanceResult, runMobileMoneyMaintenance } from "@workspace/deployment/mobile-money";
import type { Job } from "pg-boss";

export const MOBILE_MONEY_QUEUE = "mobile-money";
/** Every ten minutes: pending payments are asked about again, and reminders go out the same day they fall due. */
export const MOBILE_MONEY_CRON = "*/10 * * * *";

export interface MobileMoneyJobData {
	source?: "scheduled" | "manual";
}

export async function mobileMoneyJob(_jobs: Job<MobileMoneyJobData>[]): Promise<MobileMoneyMaintenanceResult> {
	const canEmail = Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
	const result = await runMobileMoneyMaintenance({ sendEmails: canEmail });
	if (result.checked > 0 || result.receipts > 0 || result.notices > 0) {
		console.log(
			`[mobile-money] ${result.checked} checked, ${result.activated} activated, ${result.failed} failed, ${result.expired} expired, ${result.errors} errors; ${result.receipts} receipts, ${result.notices} notices`,
		);
	}
	return result;
}
