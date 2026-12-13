/** Published case studies for the public site: no session, read-only, only what each brand agreed to show. */

import { createServerFn } from "@tanstack/react-start";
import { type PublicCaseStudy, publishedCaseStudies } from "@workspace/lib/proof/case-study/store";
import { z } from "zod";

export interface PublicStudyView {
	slug: string;
	displayName: string;
	publishedAt: string | null;
	data: PublicCaseStudy["data"];
}

const view = (study: PublicCaseStudy): PublicStudyView => ({
	slug: study.slug,
	displayName: study.displayName,
	publishedAt: study.publishedAt?.toISOString() ?? null,
	data: study.data,
});

export const listPublicCaseStudiesFn = createServerFn({ method: "GET" }).handler(async () =>
	(await publishedCaseStudies()).map(view),
);

export const getPublicCaseStudyFn = createServerFn({ method: "GET" })
	.validator(z.object({ slug: z.string().regex(/^[a-z0-9-]{3,90}$/) }))
	.handler(async ({ data }): Promise<PublicStudyView | null> => {
		const [study] = await publishedCaseStudies(data.slug);
		return study ? view(study) : null;
	});
