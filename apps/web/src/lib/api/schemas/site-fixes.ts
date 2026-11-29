import * as z from "zod";

export const siteFixSchema = z.object({
	kind: z.enum(["robots-txt", "llms-txt", "json-ld"]),
	target: z.string(),
	language: z.enum(["text", "markdown", "html"]),
	content: z.string(),
});

export const brandSiteFixesSchema = z.object({
	brandId: z.string(),
	website: z.string(),
	auditedAt: z.iso.datetime({ offset: true }),
	score: z.number().int(),
	grade: z.enum(["A", "B", "C", "D", "E"]),
	checks: z.array(z.object({ id: z.string(), status: z.enum(["pass", "warn", "fail"]) })),
	fixes: z.array(siteFixSchema),
});
