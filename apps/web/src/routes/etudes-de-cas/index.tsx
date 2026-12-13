import { createFileRoute } from "@tanstack/react-router";
import { CaseStudiesPage } from "@/marketing/pages-proof";
import { caseStudiesHead } from "@/marketing/proof-heads";
import { listPublicCaseStudiesFn } from "@/server/case-studies-public-fn";

export const Route = createFileRoute("/etudes-de-cas/")({
	loader: () => listPublicCaseStudiesFn(),
	head: () => caseStudiesHead(),
	component: function Page() {
		return <CaseStudiesPage studies={Route.useLoaderData()} />;
	},
});
