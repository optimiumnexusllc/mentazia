import * as z from "zod";

export const demandEstimateSchema = z.object({
	low: z.number().int(),
	mid: z.number().int(),
	high: z.number().int(),
	confidence: z.enum(["high", "medium", "low", "none"]),
	sources: z.array(
		z.object({
			kind: z.enum(["ai-volume", "google-volume", "search-console", "bing", "llm-mentions"]),
			volume: z.number().int(),
			keywords: z.array(z.string()),
		}),
	),
	ratio: z.object({ value: z.number(), calibrated: z.boolean(), pairs: z.number().int() }),
});

export const demandTopicSchema = z.object({
	key: z.string(),
	label: z.string(),
	keywords: z.array(z.string()),
	questions: z.array(z.string()),
	estimate: demandEstimateSchema.nullable(),
	promptTypes: z.array(
		z.object({
			type: z.string(),
			share: z.number(),
			low: z.number().int(),
			mid: z.number().int(),
			high: z.number().int(),
			examples: z.array(z.string()),
		}),
	),
	trend: z.object({
		direction: z.enum(["growing", "declining", "stable"]).nullable(),
		change: z.number().nullable(),
		peakMonths: z.array(z.number().int()),
		months: z.array(z.object({ year: z.number().int(), month: z.number().int(), volume: z.number().int().nullable() })),
	}),
	brandShare: z.number().nullable(),
	shareOfVoice: z.number().nullable(),
	leader: z.string().nullable(),
	leaderShare: z.number().nullable(),
	runs: z.number().int(),
	trackedPrompts: z.array(z.object({ promptId: z.uuid(), value: z.string() })),
});

export const demandPromptSchema = z.object({
	id: z.uuid(),
	prompt: z.string(),
	query: z.string(),
	origins: z.array(z.string()),
	topicKey: z.string().nullable(),
	stage: z.enum(["discovery", "comparison", "decision", "post-purchase"]),
	intent: z.enum(["informational", "commercial", "transactional", "navigational", "support"]),
	promptType: z.string(),
	estimate: demandEstimateSchema.nullable(),
	score: z.number(),
	factors: z.object({ volume: z.number(), intent: z.number(), gap: z.number(), ease: z.number() }),
	competitors: z.array(z.string()),
});

const serpSourceSchema = z.object({ domain: z.string(), url: z.string(), title: z.string().nullable() });

export const demandSerpSchema = z.object({
	tracked: z.number().int(),
	withOverview: z.number().int(),
	cited: z.number().int(),
	topSources: z.array(z.object({ domain: z.string(), keywords: z.number().int(), isBrand: z.boolean() })),
	keywords: z.array(
		z.object({
			keyword: z.string(),
			checkedAt: z.iso.datetime({ offset: true }),
			aiOverview: z.boolean(),
			overviewCited: z.boolean(),
			sources: z.array(serpSourceSchema),
			competitorsCited: z.array(z.string()),
			peopleAlsoAsk: z.array(z.string()),
			aiMode: z
				.object({ cited: z.boolean(), sources: z.array(serpSourceSchema), checkedAt: z.iso.datetime({ offset: true }) })
				.nullable(),
		}),
	),
});

export const brandDemandSchema = z.object({
	brandId: z.string(),
	market: z.object({ country: z.string(), language: z.string() }),
	mode: z.enum(["full", "search-data", "none"]),
	topicsAt: z.iso.datetime({ offset: true }).nullable(),
	discoveredAt: z.iso.datetime({ offset: true }).nullable(),
	notes: z.array(z.string()),
	sources: z.array(z.string()),
	interval: z.number(),
	topics: z.array(demandTopicSchema),
	prompts: z.array(demandPromptSchema),
	serp: demandSerpSchema,
});

export type BrandDemand = z.infer<typeof brandDemandSchema>;
