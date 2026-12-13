import { createFileRoute } from "@tanstack/react-router";
import { requireBrandAccess } from "@/lib/auth/helpers";
import { auth } from "@/lib/auth/server";
import { exportKit } from "@/server/kit";

/** A real download (not a server function) so the browser saves the ZIP under its own name. */
export const Route = createFileRoute("/api/kit/$brandId")({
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
				const lang = new URL(request.url).searchParams.get("lang") === "en" ? "en" : "fr";
				const kit = await exportKit(params.brandId, lang);
				if (!kit) return new Response("Not ready", { status: 409 });
				return new Response(new Uint8Array(kit.bytes), {
					headers: {
						"Content-Type": "application/zip",
						"Content-Disposition": `attachment; filename="${kit.filename}"`,
						"Cache-Control": "private, no-store",
						"X-Content-Type-Options": "nosniff",
					},
				});
			},
		},
	},
});
