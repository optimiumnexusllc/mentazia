import { z } from "zod";

/** The periods a shared dashboard offers, the same as the client report's. */
export const SHARE_PERIODS = [7, 30, 90] as const;
export type SharePeriod = (typeof SHARE_PERIODS)[number];
export const DEFAULT_SHARE_PERIOD: SharePeriod = 30;

export function isSharePeriod(value: unknown): value is SharePeriod {
	return typeof value === "number" && (SHARE_PERIODS as readonly number[]).includes(value);
}

export const sharePeriodSchema = z.custom<SharePeriod>(isSharePeriod);

/** The longest token any public link carries, checked before anything else reads it. */
export const MAX_PUBLIC_TOKEN_LENGTH = 100;
