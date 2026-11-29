import { createFileRoute } from "@tanstack/react-router";
import { featuresHead } from "@/marketing/heads";
import { FeaturesPage } from "@/marketing/pages-main";

export const Route = createFileRoute("/en/features")({
	head: () => featuresHead(),
	component: FeaturesPage,
});
