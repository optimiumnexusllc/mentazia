import { createFileRoute } from "@tanstack/react-router";
import { howItWorksHead } from "@/marketing/heads";
import { HowItWorksPage } from "@/marketing/pages-services";

export const Route = createFileRoute("/comment-ca-marche")({
	head: () => howItWorksHead(),
	component: HowItWorksPage,
});
