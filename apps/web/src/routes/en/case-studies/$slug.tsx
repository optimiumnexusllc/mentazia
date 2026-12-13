import { createFileRoute, notFound } from "@tanstack/react-router";
import { CaseStudyPage } from "@/marketing/pages-proof";
import { caseStudyHead } from "@/marketing/proof-heads";
import { getPublicCaseStudyFn } from "@/server/case-studies-public-fn";

export const Route = createFileRoute("/en/case-studies/$slug")({
	loader: async ({ params }) => {
		if (!/^[a-z0-9-]{3,90}$/.test(params.slug)) throw notFound();
		const study = await getPublicCaseStudyFn({ data: { slug: params.slug } });
		if (!study) throw notFound();
		return study;
	},
	head: ({ loaderData }) => (loaderData ? caseStudyHead(loaderData) : {}),
	component: function Page() {
		return <CaseStudyPage study={Route.useLoaderData()} />;
	},
});
