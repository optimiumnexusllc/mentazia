import { createFileRoute } from "@tanstack/react-router";
import { unsubscribeFromDigest } from "@workspace/deployment/digest";
import { unsubscribeRecipient, verifyReportUnsubscribe } from "@workspace/lib/agency";
import { verifyEmailToken } from "@workspace/lib/digest/token";

/**
 * RFC 8058 one-click unsubscribe: mail clients POST here straight from the
 * List-Unsubscribe header. A GET (someone opening the header link in a browser)
 * goes to the confirmation page instead, so link scanners never unsubscribe anyone.
 */
export const Route = createFileRoute("/api/unsubscribe/")({
	server: {
		handlers: {
			GET: ({ request }) => {
				const url = new URL(request.url);
				const token = url.searchParams.get("token") ?? "";
				return new Response(null, {
					status: 303,
					headers: { Location: `/unsubscribe?token=${encodeURIComponent(token)}` },
				});
			},
			POST: async ({ request }) => {
				const token = new URL(request.url).searchParams.get("token") ?? "";
				const userId = verifyEmailToken("unsubscribe-digest", token);
				const report = userId ? null : verifyReportUnsubscribe(token);
				if (userId) await unsubscribeFromDigest(userId);
				else if (report) await unsubscribeRecipient(report.brandId, report.email);
				else return new Response("Invalid link", { status: 400 });
				return new Response("Unsubscribed", { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
			},
		},
	},
});
