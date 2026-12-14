import { createFileRoute, notFound } from "@tanstack/react-router";
import { ComparePageView } from "@/marketing/acquisition/compare-pages";
import { comparePageFor } from "@/marketing/acquisition/comparisons";
import { compareHead } from "@/marketing/acquisition/heads";

export const Route = createFileRoute("/comparatifs/$slug")({
	loader: ({ params }) => {
		const found = comparePageFor(params.slug, "fr");
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? compareHead(loaderData) : {}),
	component: function Page() {
		return <ComparePageView page={Route.useLoaderData()} />;
	},
});
