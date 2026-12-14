import { createFileRoute } from "@tanstack/react-router";
import { homeHead } from "@/marketing/heads";
import { HomePage } from "@/marketing/pages-main";

export const Route = createFileRoute("/en/")({
	head: () => homeHead(),
	component: HomePage,
});
