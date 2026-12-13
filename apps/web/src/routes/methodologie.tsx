import { createFileRoute } from "@tanstack/react-router";
import { MethodologyPage } from "@/marketing/pages-proof";
import { methodologyHead } from "@/marketing/proof-heads";

export const Route = createFileRoute("/methodologie")({
	head: () => methodologyHead(),
	component: MethodologyPage,
});
