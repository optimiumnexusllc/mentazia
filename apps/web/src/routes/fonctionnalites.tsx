import { createFileRoute } from "@tanstack/react-router";
import { featuresHead } from "@/marketing/heads";
import { FeaturesPage } from "@/marketing/pages-main";

export const Route = createFileRoute("/fonctionnalites")({
	head: () => featuresHead(),
	component: FeaturesPage,
});
