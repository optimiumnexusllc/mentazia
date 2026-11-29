import { createFileRoute, notFound } from "@tanstack/react-router";
import { INDUSTRIES } from "@/marketing/content";
import { industryHead } from "@/marketing/heads";
import { IndustryPage } from "@/marketing/pages-content";

export const Route = createFileRoute("/secteurs/$slug")({
	loader: ({ params }) => {
		const found = INDUSTRIES.find((item) => item.slug.fr === params.slug);
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? industryHead(loaderData) : {}),
	component: function Page() {
		return <IndustryPage industry={Route.useLoaderData()} />;
	},
});
