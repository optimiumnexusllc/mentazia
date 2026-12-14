import { createFileRoute } from "@tanstack/react-router";
import { CompareIndexPage } from "@/marketing/acquisition/compare-pages";
import { compareIndexHead } from "@/marketing/acquisition/heads";

export const Route = createFileRoute("/comparatifs/")({
	head: () => compareIndexHead(),
	component: CompareIndexPage,
});
