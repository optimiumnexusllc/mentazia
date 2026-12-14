import { createFileRoute } from "@tanstack/react-router";
import { publishedCaseStudies } from "@workspace/lib/proof/case-study/store";
import { hostsFromEnv } from "@/lib/site-routing";
import { appSitemap, SITE_UPDATED, type SitemapEntry, siteSitemap } from "@/marketing/feeds";
import { APP_URL, caseStudyPath } from "@/marketing/paths";

/** Published case studies are public pages too; the sitemap still answers if the database does not. */
async function caseStudyEntries(): Promise<SitemapEntry[]> {
	try {
		return (await publishedCaseStudies()).map((study) => ({
			path: caseStudyPath(study.slug),
			updated: study.publishedAt?.toISOString().slice(0, "YYYY-MM-DD".length) ?? SITE_UPDATED,
		}));
	} catch {
		return [];
	}
}

export const Route = createFileRoute("/sitemap.xml")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const hosts = hostsFromEnv();
				const onApp = hosts !== null && new URL(request.url).host === hosts.app.host;
				return new Response(onApp ? appSitemap(APP_URL) : siteSitemap(await caseStudyEntries()), {
					headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
				});
			},
		},
	},
});
