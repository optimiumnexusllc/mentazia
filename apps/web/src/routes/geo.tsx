import { createFileRoute } from "@tanstack/react-router";
import { guideHead } from "@/marketing/heads";
import { GuidePage } from "@/marketing/pages-content";

export const Route = createFileRoute("/geo")({
	head: () => guideHead(),
	component: GuidePage,
});
