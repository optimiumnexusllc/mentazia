import { createFileRoute } from "@tanstack/react-router";
import { useCasesHead } from "@/marketing/acquisition/heads";
import { UseCasesPage } from "@/marketing/acquisition/use-case-pages";

export const Route = createFileRoute("/cas-usage/")({
	head: () => useCasesHead(),
	component: UseCasesPage,
});
