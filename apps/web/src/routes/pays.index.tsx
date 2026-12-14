import { createFileRoute } from "@tanstack/react-router";
import { countriesHead } from "@/marketing/acquisition/heads";
import { CountriesPage } from "@/marketing/acquisition/country-pages";

export const Route = createFileRoute("/pays/")({
	head: () => countriesHead(),
	component: CountriesPage,
});
