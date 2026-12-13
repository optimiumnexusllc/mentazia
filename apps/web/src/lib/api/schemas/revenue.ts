import * as z from "zod";

const amounts = z.record(z.string(), z.number());

const sourceSchema = z.object({
	connected: z.boolean(),
	lastDataAt: z.iso.datetime({ offset: true }).nullable(),
});

const bucketSchema = z.object({
	orders: z.number().int(),
	revenue: z.number(),
	unconverted: amounts,
});

export const brandRevenueSchema = z.object({
	brandId: z.string(),
	currency: z.string(),
	period: z.object({
		from: z.iso.datetime({ offset: true }),
		to: z.iso.datetime({ offset: true }),
		days: z.number().int(),
	}),
	sources: z.object({ shopify: sourceSchema, woocommerce: sourceSchema, ga4: sourceSchema }),
	lastClick: bucketSchema.extend({
		averageOrderValue: z.number().nullable(),
		previousOrders: z.number().int(),
		previousRevenue: z.number(),
	}),
	firstTouch: bucketSchema,
	assisted: bucketSchema,
	storeShare: z.number().nullable(),
	byAssistant: z.array(
		z.object({
			assistant: z.string(),
			visibility: z.number().nullable(),
			visits: z.number().int(),
			conversions: z.number().int(),
			orders: z.number().int(),
			revenue: z.number(),
			averageOrderValue: z.number().nullable(),
		}),
	),
	landingPages: z.array(
		z.object({
			path: z.string(),
			visits: z.number().int(),
			orders: z.number().int(),
			revenue: z.number(),
		}),
	),
	roi: z.object({
		cost: z.number().nullable(),
		roi: z.number().nullable(),
		basis: z.enum(["revenue", "margin"]).nullable(),
		missingMonths: z.array(z.string()),
	}),
	estimates: z.object({
		citationValue: z.number().nullable(),
		influence: z.object({
			status: z.enum(["estimate", "insufficient", "unavailable"]),
			value: z.number().nullable(),
			low: z.number().nullable(),
			high: z.number().nullable(),
			currency: z.string().nullable(),
		}),
	}),
	deduplication: z.object({ duplicates: z.number().int(), unmatchedGa4Orders: z.number().int() }),
	rates: z.array(
		z.object({ pair: z.string(), rate: z.number(), day: z.string().nullable(), source: z.string() }),
	),
});

export const brandRevenueQuery = z.object({
	days: z.enum(["7", "30", "90"]).default("30"),
});
