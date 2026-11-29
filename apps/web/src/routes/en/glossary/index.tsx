import { createFileRoute } from "@tanstack/react-router";
import { glossaryHead } from "@/marketing/heads";
import { GlossaryPage } from "@/marketing/pages-content";

export const Route = createFileRoute("/en/glossary/")({
	head: () => glossaryHead(),
	component: GlossaryPage,
});
