import { createFileRoute } from "@tanstack/react-router";
import { resourcesIndexHead } from "@/marketing/resources/heads";
import { ResourcesIndexPage } from "@/marketing/resources/pages";

export const Route = createFileRoute("/en/resources/")({
	head: () => resourcesIndexHead(),
	component: ResourcesIndexPage,
});
