import { createFileRoute } from "@tanstack/react-router";
import { aiCheckHead } from "@/marketing/heads";
import { PAGES } from "@/marketing/paths";
import { AiCheckPage } from "@/marketing/tools/ai-check-page";
import { AI_CHECK_FORM, handleToolPost } from "@/server/public-tools";
import { getAiCheckPageFn, toolPageHeaders } from "@/server/public-tools-fn";

export const Route = createFileRoute("/en/ai-check")({
	validateSearch: (search: Record<string, unknown>): { r?: string } =>
		typeof search.r === "string" ? { r: search.r } : {},
	loaderDeps: ({ search }) => ({ token: search.r }),
	loader: ({ deps }) => getAiCheckPageFn({ data: { token: deps.token } }),
	head: ({ loaderData }) => aiCheckHead({ personal: Boolean(loaderData?.outcome) }),
	headers: ({ loaderData }) => toolPageHeaders(loaderData),
	server: {
		handlers: {
			POST: ({ request, next }) =>
				handleToolPost(request, AI_CHECK_FORM, {
					page: PAGES.aiCheck.en,
					resultAnchor: "check-result",
					render: next,
				}),
		},
	},
	component: function Page() {
		const { available, outcome, captchaSiteKey } = Route.useLoaderData();
		return <AiCheckPage available={available} outcome={outcome} captchaSiteKey={captchaSiteKey} />;
	},
});
