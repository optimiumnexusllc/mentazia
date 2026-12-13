import * as z from "zod";
import { dateRangeSchema } from "./date-range";
import { paginationSchema } from "./pagination";

const ratio = z.number().gte(0).lte(1).nullable();

export const timeseriesPointSchema = z.object({
	date: z.iso.date(),
	model: z.string(),
	answers: z.int(),
	mentions: z.int(),
	visibility: ratio,
	shareOfVoice: ratio,
	sentiment: ratio,
	citations: z.int(),
});

export const brandTimeseriesSchema = z.object({
	brandId: z.string(),
	range: dateRangeSchema,
	data: z.array(timeseriesPointSchema),
	pagination: paginationSchema,
});
