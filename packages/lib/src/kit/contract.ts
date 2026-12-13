/**
 * The payload of each kit asset kind. The kit feature produces assets; the apply
 * feature puts them on the site (WordPress plugin, hosted files) or explains how
 * to do it by hand. Both sides validate with these schemas.
 */

import { z } from "zod";

const url = z.string().url();

export const kitPayloads = {
	/** One JSON-LD block, site-wide or for one page. */
	jsonld: z.object({ scope: z.enum(["site", "page"]), url: url.optional(), json: z.record(z.string(), z.unknown()) }),
	/** Questions and answers shown on a page, with FAQPage markup. */
	faq: z.object({
		url: url.optional(),
		heading: z.string().optional(),
		items: z.array(z.object({ question: z.string().min(3), answer: z.string().min(3) })).min(1),
	}),
	/** A new page to create (draft by default). */
	page: z.object({
		title: z.string().min(3),
		slug: z.string().min(1),
		markdown: z.string().min(1),
		metaDescription: z.string().max(320).optional(),
		jsonld: z.array(z.record(z.string(), z.unknown())).optional(),
		postType: z.enum(["page", "post"]).default("page"),
	}),
	/** Changes to an existing page: new title/description, sections to add. */
	"page-update": z.object({
		url,
		title: z.string().optional(),
		metaDescription: z.string().max(320).optional(),
		appendMarkdown: z.string().optional(),
		notes: z.string().optional(),
	}),
	meta: z.object({ url, title: z.string().optional(), description: z.string().max(320).optional() }),
	"llms-txt": z.object({ content: z.string().min(1) }),
	/** robots.txt rules to make sure answer crawlers are allowed. */
	"robots-rules": z.object({ allow: z.array(z.string()), disallow: z.array(z.string()).default([]) }),
	redirect: z.object({
		from: z.string(),
		to: z.string(),
		status: z.union([z.literal(301), z.literal(302)]).default(301),
	}),
	"local-business": z.object({ json: z.record(z.string(), z.unknown()) }),
	/** Product feed settings (format and source). */
	"product-feed": z.object({ format: z.enum(["openai", "google-merchant", "json"]), source: z.string() }),
	/** A file to host or download (e.g. press kit). */
	file: z.object({ filename: z.string(), mimeType: z.string(), content: z.string() }),
} as const;

export type KitPayloads = { [K in keyof typeof kitPayloads]: z.infer<(typeof kitPayloads)[K]> };
