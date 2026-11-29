import { createFileRoute } from "@tanstack/react-router";
import { guideHead } from "@/marketing/heads";
import { GuidePage } from "@/marketing/pages-content";

export const Route = createFileRoute("/en/geo")({
	head: () => guideHead(),
	component: GuidePage,
});
