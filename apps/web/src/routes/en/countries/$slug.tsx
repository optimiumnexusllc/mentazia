import { createFileRoute, notFound } from "@tanstack/react-router";
import { COUNTRIES } from "@/marketing/acquisition/countries";
import { countryHead } from "@/marketing/acquisition/heads";
import { CountryPage } from "@/marketing/acquisition/country-pages";

export const Route = createFileRoute("/en/countries/$slug")({
	loader: ({ params }) => {
		const found = COUNTRIES.find((item) => item.slug.en === params.slug);
		if (!found) throw notFound();
		return found;
	},
	head: ({ loaderData }) => (loaderData ? countryHead(loaderData) : {}),
	component: function Page() {
		return <CountryPage country={Route.useLoaderData()} />;
	},
});
