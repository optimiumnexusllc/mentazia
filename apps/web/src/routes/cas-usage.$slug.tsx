import { createFileRoute, notFound } from "@tanstack/react-router";
import { useCaseHead } from "@/marketing/acquisition/heads";
import { UseCasePage } from "@/marketing/acquisition/use-case-pages";
import { USE_CASES } from "@/marketing/acquisition/use-cases";

export const Route = createFileRoute("/cas-usage/$slug")({
	loader: ({ params }) => {
		const found = USE_CASES.find((item) => item.slug.fr === params.slug);
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? useCaseHead(loaderData) : {}),
	component: function Page() {
		return <UseCasePage useCase={Route.useLoaderData()} />;
	},
});
