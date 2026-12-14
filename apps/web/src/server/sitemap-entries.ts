import { publishedCaseStudies } from "@workspace/lib/proof/case-study/store";
import { SITE_UPDATED, type SitemapEntry } from "@/marketing/feeds";
import { caseStudyPath } from "@/marketing/paths";

/** Published case studies are public pages too; the sitemap still answers if the database does not. */
export async function caseStudyEntries(): Promise<SitemapEntry[]> {
	try {
		return (await publishedCaseStudies()).map((study) => ({
			path: caseStudyPath(study.slug),
			updated: study.publishedAt?.toISOString().slice(0, "YYYY-MM-DD".length) ?? SITE_UPDATED,
		}));
	} catch {
		return [];
	}
}
