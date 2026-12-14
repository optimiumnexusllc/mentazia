import { createFileRoute } from "@tanstack/react-router";
import { compareIndexHead } from "@/marketing/acquisition/heads";
import { CompareIndexPage } from "@/marketing/acquisition/compare-pages";

export const Route = createFileRoute("/comparatifs/")({
	head: () => compareIndexHead(),
	component: CompareIndexPage,
});
