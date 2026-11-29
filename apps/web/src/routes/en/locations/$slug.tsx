import { createFileRoute, notFound } from "@tanstack/react-router";
import { CITIES } from "@/marketing/content";
import { locationHead } from "@/marketing/heads";
import { LocationPage } from "@/marketing/pages-content";

export const Route = createFileRoute("/en/locations/$slug")({
	loader: ({ params }) => {
		const found = CITIES.find((item) => item.slug === params.slug);
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? locationHead(loaderData) : {}),
	component: function Page() {
		return <LocationPage city={Route.useLoaderData()} />;
	},
});
