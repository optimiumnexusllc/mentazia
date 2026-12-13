const WEEK = 7;
const MONTH = 30;
const QUARTER = 90;

/** The periods the AI revenue page offers, in days. */
export const REVENUE_WINDOWS = [WEEK, MONTH, QUARTER] as const;
export type RevenueWindow = (typeof REVENUE_WINDOWS)[number];
export const DEFAULT_REVENUE_WINDOW: RevenueWindow = MONTH;
