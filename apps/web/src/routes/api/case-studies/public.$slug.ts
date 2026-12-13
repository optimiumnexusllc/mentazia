import { createFileRoute } from "@tanstack/react-router";
import { isLocale } from "@workspace/i18n";
import { renderCaseStudyPdf } from "@workspace/lib/client-report";
import { publishedCaseStudies } from "@workspace/lib/proof/case-study/store";

const SLUG = /^[a-z0-9-]{3,90}$/;

/** The PDF of a published study whose brand's consent still stands. */
export const Route = createFileRoute("/api/case-studies/public/$slug")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const [study] = SLUG.test(params.slug) ? await publishedCaseStudies(params.slug) : [];
				if (!study) return new Response("Not found", { status: 404 });
				const lang = new URL(request.url).searchParams.get("lang");
				const bytes = await renderCaseStudyPdf(study.data, isLocale(lang) ? lang : "fr");
				return new Response(Buffer.from(bytes), {
					headers: {
						"Content-Type": "application/pdf",
						"Content-Disposition": `attachment; filename="etude-de-cas-${study.slug}.pdf"`,
						"Cache-Control": "public, max-age=300",
						"X-Content-Type-Options": "nosniff",
					},
				});
			},
		},
	},
});
