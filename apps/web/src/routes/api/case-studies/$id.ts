import { createFileRoute } from "@tanstack/react-router";
import { isLocale } from "@workspace/i18n";
import { renderCaseStudyPdf } from "@workspace/lib/client-report";
import { caseStudyById } from "@workspace/lib/proof/case-study/store";
import { isConfirmedPlatformAdmin, requireBrandAccess } from "@/lib/auth/helpers";
import { auth } from "@/lib/auth/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A study's PDF, whatever its status, for the instance's administrators and the brand's own members. */
export const Route = createFileRoute("/api/case-studies/$id")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const session = await auth.api.getSession({
					headers: request.headers,
					query: { disableCookieCache: true },
				});
				if (!session) return new Response("Unauthorized", { status: 401 });
				const study = UUID.test(params.id) ? await caseStudyById(params.id) : null;
				if (!study) return new Response("Not found", { status: 404 });
				if (!(await isConfirmedPlatformAdmin(session))) {
					try {
						await requireBrandAccess(session.user.id, study.brandId);
					} catch {
						return new Response("Not found", { status: 404 });
					}
				}
				const lang = new URL(request.url).searchParams.get("lang");
				const locale = isLocale(lang) ? lang : "fr";
				const bytes = await renderCaseStudyPdf(study.data, locale);
				return new Response(Buffer.from(bytes), {
					headers: {
						"Content-Type": "application/pdf",
						"Content-Disposition": `attachment; filename="etude-de-cas-${study.slug}.pdf"`,
						"Cache-Control": "private, no-store",
						"X-Content-Type-Options": "nosniff",
					},
				});
			},
		},
	},
});
