import { createFileRoute } from "@tanstack/react-router";
import { countriesHead } from "@/marketing/acquisition/heads";
import { CountriesPage } from "@/marketing/acquisition/country-pages";

export const Route = createFileRoute("/en/countries/")({
	head: () => countriesHead(),
	component: CountriesPage,
});
