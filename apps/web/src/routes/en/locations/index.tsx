import { createFileRoute } from "@tanstack/react-router";
import { locationsHead } from "@/marketing/heads";
import { LocationsPage } from "@/marketing/pages-content";

export const Route = createFileRoute("/en/locations/")({
	head: () => locationsHead(),
	component: LocationsPage,
});
