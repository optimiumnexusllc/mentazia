import { createFileRoute } from "@tanstack/react-router";
import { resourcesIndexHead } from "@/marketing/resources/heads";
import { ResourcesIndexPage } from "@/marketing/resources/pages";

export const Route = createFileRoute("/ressources/")({
	head: () => resourcesIndexHead(),
	component: ResourcesIndexPage,
});
