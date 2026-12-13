import * as z from "zod";

export const accuracyErrorSchema = z.object({
	id: z.uuid(),
	fact: z.string(),
	category: z.string(),
	importance: z.enum(["high", "medium", "low"]),
	stated: z.string(),
	expected: z.string(),
	status: z.enum(["new", "fixing"]),
	firstSeenAt: z.iso.datetime({ offset: true }),
	lastSeenAt: z.iso.datetime({ offset: true }),
	occurrences: z.number().int(),
	models: z.array(z.string()),
	likelySources: z.array(z.object({ domain: z.string(), answers: z.number().int() })),
});

export const brandAccuracyErrorsSchema = z.object({
	brandId: z.string(),
	accuracy: z.number().nullable(),
	answersChecked: z.number().int(),
	errors: z.array(accuracyErrorSchema),
});
