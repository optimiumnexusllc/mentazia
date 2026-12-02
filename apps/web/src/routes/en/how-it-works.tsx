import { createFileRoute } from "@tanstack/react-router";
import { howItWorksHead } from "@/marketing/heads";
import { HowItWorksPage } from "@/marketing/pages-services";

export const Route = createFileRoute("/en/how-it-works")({
	head: () => howItWorksHead(),
	component: HowItWorksPage,
});
