import { createFileRoute, notFound } from "@tanstack/react-router";
import { COUNTRIES } from "@/marketing/acquisition/countries";
import { CountryPage } from "@/marketing/acquisition/country-pages";
import { countryHead } from "@/marketing/acquisition/heads";

export const Route = createFileRoute("/pays/$slug")({
	loader: ({ params }) => {
		const found = COUNTRIES.find((item) => item.slug.fr === params.slug);
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? countryHead(loaderData) : {}),
	component: function Page() {
		return <CountryPage country={Route.useLoaderData()} />;
	},
});
