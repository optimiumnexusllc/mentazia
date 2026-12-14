import { createFileRoute } from "@tanstack/react-router";
import { servicesHead } from "@/marketing/heads";
import { GeoServicesPage } from "@/marketing/pages-services";
import { PAGES } from "@/marketing/paths";
import { handleToolPost, QUOTE_FORM } from "@/server/public-tools";
import { getQuoteOutcomeFn, toolPageHeaders } from "@/server/public-tools-fn";

export const Route = createFileRoute("/accompagnement-geo")({
	validateSearch: (search: Record<string, unknown>): { r?: string } =>
		typeof search.r === "string" ? { r: search.r } : {},
	loaderDeps: ({ search }) => ({ token: search.r }),
	loader: ({ deps }) => getQuoteOutcomeFn({ data: { token: deps.token } }),
	head: ({ loaderData }) => servicesHead({ personal: Boolean(loaderData?.outcome) }),
	headers: ({ loaderData }) => toolPageHeaders(loaderData),
	server: {
		handlers: {
			POST: ({ request, next }) =>
				handleToolPost(request, QUOTE_FORM, { page: PAGES.services.fr, resultAnchor: "devis", render: next }),
		},
	},
	component: function Page() {
		const { outcome, captchaSiteKey } = Route.useLoaderData();
		return <GeoServicesPage outcome={outcome} captchaSiteKey={captchaSiteKey} />;
	},
});
