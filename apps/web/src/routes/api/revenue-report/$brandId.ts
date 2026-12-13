import { createFileRoute } from "@tanstack/react-router";
import { isLocale } from "@workspace/i18n";
import { buildRevenueReport } from "@workspace/lib/revenue/report";
import { requireBrandAccess } from "@/lib/auth/helpers";
import { auth } from "@/lib/auth/server";

/** The one-page "What AI brings in" PDF for the last full month, as a real download. */
export const Route = createFileRoute("/api/revenue-report/$brandId")({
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
				const lang = search.get("lang");
				const { bytes, filename } = await buildRevenueReport(params.brandId, { locale: isLocale(lang) ? lang : "fr" });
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
