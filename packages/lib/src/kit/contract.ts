/**
 * The payload of each kit asset kind. The kit feature produces assets; the apply
 * feature puts them on the site (WordPress plugin, hosted files) or explains how
 * to do it by hand. Both sides validate with these schemas.
 */

import { z } from "zod";

const url = z.string().url();
// A plain file name, also its path inside the kit's ZIP. Matches "press-kit.md", "open-graph.html"; rejects "../x", ".env", "a/b".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9%5D%5BA-Za-z0-9._-%5D%7B0%2C80%7D%24&flags=gm&testString=press-kit.md%0Aopen-graph.html%0A..%2Fx%0A.env%0Aa%2Fb
export const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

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
	file: z.object({ filename: z.string().regex(SAFE_FILENAME), mimeType: z.string(), content: z.string() }),
} as const;

export type KitPayloads = { [K in keyof typeof kitPayloads]: z.infer<(typeof kitPayloads)[K]> };

function blank(text: unknown): boolean {
	return typeof text !== "string" || !text.trim();
}

/** Advice for a page with nothing to write on it (no title, description or section): it can be read, not applied. */
export function adviceOnly(kind: string, payload: unknown): boolean {
	const fields = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
	if (kind === "page-update")
		return blank(fields.title) && blank(fields.metaDescription) && blank(fields.appendMarkdown);
	if (kind === "meta") return blank(fields.title) && blank(fields.description);
	return false;
}
