import { createFileRoute, notFound } from "@tanstack/react-router";
import { articleByKey, findArticle } from "@/marketing/resources/articles";
import { articleHead } from "@/marketing/resources/heads";
import { ArticlePage } from "@/marketing/resources/pages";

export const Route = createFileRoute("/en/resources/$slug")({
	loader: ({ params }) => {
		const found = findArticle(params.slug, "en");
		if (!found) throw notFound();
		return found.key;
	},
	head: ({ loaderData }) => {
		const article = loaderData ? articleByKey(loaderData) : undefined;
		return article ? articleHead(article) : {};
	},
	component: function Page() {
		const article = articleByKey(Route.useLoaderData());
		if (!article) throw notFound();
		return <ArticlePage article={article} />;
	},
});
