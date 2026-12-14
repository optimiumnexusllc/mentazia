import { createFileRoute } from "@tanstack/react-router";
import { pricingHead } from "@/marketing/heads";
import { PricingPage } from "@/marketing/pages-main";

export const Route = createFileRoute("/en/pricing")({
	head: () => pricingHead(),
	component: PricingPage,
});
