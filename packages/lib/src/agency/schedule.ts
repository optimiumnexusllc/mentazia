/**
 * When scheduled client reports go out: weekly reports on Monday morning,
 * monthly ones on the 1st, both at 07:10 UTC (early morning in West Africa and
 * France), covering the 7 or 30 days just ended.
 */

export type ReportFrequency = "monthly" | "weekly";

export const REPORT_FREQUENCIES: readonly ReportFrequency[] = ["monthly", "weekly"];

export const SEND_HOUR_UTC = 7;
export const SEND_MINUTE_UTC = 10;

export function isReportFrequency(value: string): value is ReportFrequency {
	return (REPORT_FREQUENCIES as readonly string[]).includes(value);
}

export function reportPeriodDays(frequency: ReportFrequency): 7 | 30 {
	return frequency === "weekly" ? 7 : 30;
}

function atSendTime(year: number, month: number, day: number): Date {
	return new Date(Date.UTC(year, month, day, SEND_HOUR_UTC, SEND_MINUTE_UTC));
}

/** The first send time strictly after `after`. */
export function nextSendAt(frequency: ReportFrequency, after: Date): Date {
	const year = after.getUTCFullYear();
	const month = after.getUTCMonth();
	if (frequency === "monthly") {
		const thisMonth = atSendTime(year, month, 1);
		return thisMonth > after ? thisMonth : atSendTime(year, month + 1, 1);
	}
	const daysToMonday = (8 - after.getUTCDay()) % 7;
	const candidate = atSendTime(year, month, after.getUTCDate() + daysToMonday);
	return candidate > after ? candidate : atSendTime(year, month, after.getUTCDate() + daysToMonday + 7);
}
