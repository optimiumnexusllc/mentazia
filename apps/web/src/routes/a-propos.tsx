import { createFileRoute } from "@tanstack/react-router";
import { aboutHead } from "@/marketing/heads";
import { AboutPage } from "@/marketing/pages-content";

export const Route = createFileRoute("/a-propos")({
	head: () => aboutHead(),
	component: AboutPage,
});
