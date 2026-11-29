import { createFileRoute, notFound } from "@tanstack/react-router";
import { INDUSTRIES } from "@/marketing/content";
import { industryHead } from "@/marketing/heads";
import { IndustryPage } from "@/marketing/pages-content";

export const Route = createFileRoute("/en/industries/$slug")({
	loader: ({ params }) => {
		const found = INDUSTRIES.find((item) => item.slug.en === params.slug);
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? industryHead(loaderData) : {}),
	component: function Page() {
		return <IndustryPage industry={Route.useLoaderData()} />;
	},
});
