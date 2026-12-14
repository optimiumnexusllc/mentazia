import { createFileRoute } from "@tanstack/react-router";
import { auditHead } from "@/marketing/heads";
import { PAGES } from "@/marketing/paths";
import { PublicAuditPage } from "@/marketing/tools/audit-page";
import { AUDIT_FORM, handleToolPost } from "@/server/public-tools";
import { getAuditOutcomeFn, toolPageHeaders } from "@/server/public-tools-fn";

export const Route = createFileRoute("/en/audit")({
	validateSearch: (search: Record<string, unknown>): { r?: string } =>
		typeof search.r === "string" ? { r: search.r } : {},
	loaderDeps: ({ search }) => ({ token: search.r }),
	loader: ({ deps }) => getAuditOutcomeFn({ data: { token: deps.token } }),
	head: ({ loaderData }) => auditHead({ personal: Boolean(loaderData?.outcome) }),
	headers: ({ loaderData }) => toolPageHeaders(loaderData),
	server: {
		handlers: {
			POST: ({ request, next }) =>
				handleToolPost(request, AUDIT_FORM, {
					page: PAGES.audit.en,
					resultAnchor: "audit-result",
					render: next,
				}),
		},
	},
	component: function Page() {
		const { outcome, captchaSiteKey } = Route.useLoaderData();
		return <PublicAuditPage outcome={outcome} captchaSiteKey={captchaSiteKey} />;
	},
});
