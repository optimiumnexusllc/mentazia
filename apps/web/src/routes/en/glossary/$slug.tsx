import { createFileRoute, notFound } from "@tanstack/react-router";
import { GLOSSARY } from "@/marketing/content";
import { termHead } from "@/marketing/heads";
import { TermPage } from "@/marketing/pages-content";

export const Route = createFileRoute("/en/glossary/$slug")({
	loader: ({ params }) => {
		const found = GLOSSARY.find((item) => item.slug.en === params.slug);
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? termHead(loaderData) : {}),
	component: function Page() {
		return <TermPage term={Route.useLoaderData()} />;
	},
});
