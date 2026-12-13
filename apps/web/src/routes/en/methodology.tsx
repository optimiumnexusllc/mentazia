import { createFileRoute } from "@tanstack/react-router";
import { MethodologyPage } from "@/marketing/pages-proof";
import { methodologyHead } from "@/marketing/proof-heads";

export const Route = createFileRoute("/en/methodology")({
	head: () => methodologyHead(),
	component: MethodologyPage,
});
