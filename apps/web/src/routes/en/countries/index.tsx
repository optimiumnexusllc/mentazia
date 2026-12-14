import { createFileRoute } from "@tanstack/react-router";
import { CountriesPage } from "@/marketing/acquisition/country-pages";
import { countriesHead } from "@/marketing/acquisition/heads";

export const Route = createFileRoute("/en/countries/")({
	head: () => countriesHead(),
	component: CountriesPage,
});
