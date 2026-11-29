import { createFileRoute } from "@tanstack/react-router";
import { industriesHead } from "@/marketing/heads";
import { IndustriesPage } from "@/marketing/pages-content";

export const Route = createFileRoute("/en/industries/")({
	head: () => industriesHead(),
	component: IndustriesPage,
});
