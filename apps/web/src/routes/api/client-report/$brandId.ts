import { createFileRoute } from "@tanstack/react-router";
import { isLocale } from "@workspace/i18n";
import { requireBrandAccess } from "@/lib/auth/helpers";
import { auth } from "@/lib/auth/server";
import { buildClientReport, REPORT_PERIODS, type ReportPeriod } from "@/server/client-report";

/** A real download (not a server function) so the browser saves the PDF under its own name. */
export const Route = createFileRoute("/api/client-report/$brandId")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const session = await auth.api.getSession({ headers: request.headers });
				if (!session) return new Response("Unauthorized", { status: 401 });
				try {
					await requireBrandAccess(session.user.id, params.brandId);
				} catch {
					return new Response("Not found", { status: 404 });
				}
				const search = new URL(request.url).searchParams;
				const requestedDays = Number(search.get("days"));
				const days: ReportPeriod = (REPORT_PERIODS as readonly number[]).includes(requestedDays)
					? (requestedDays as ReportPeriod)
					: 30;
				const lang = search.get("lang");
				const locale = isLocale(lang) ? lang : "fr";
				const { bytes, filename } = await buildClientReport(params.brandId, { days, locale });
				return new Response(Buffer.from(bytes), {
					headers: {
						"Content-Type": "application/pdf",
						"Content-Disposition": `${search.get("inline") === "1" ? "inline" : "attachment"}; filename="${filename}"`,
						"Cache-Control": "private, no-store",
						"X-Content-Type-Options": "nosniff",
					},
				});
			},
		},
	},
});
