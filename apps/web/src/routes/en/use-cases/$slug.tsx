import { createFileRoute, notFound } from "@tanstack/react-router";
import { USE_CASES } from "@/marketing/acquisition/use-cases";
import { useCaseHead } from "@/marketing/acquisition/heads";
import { UseCasePage } from "@/marketing/acquisition/use-case-pages";

export const Route = createFileRoute("/en/use-cases/$slug")({
	loader: ({ params }) => {
		const found = USE_CASES.find((item) => item.slug.en === params.slug);
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? useCaseHead(loaderData) : {}),
	component: function Page() {
		return <UseCasePage useCase={Route.useLoaderData()} />;
	},
});
