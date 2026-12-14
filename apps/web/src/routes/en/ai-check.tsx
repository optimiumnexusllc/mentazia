import { createFileRoute } from "@tanstack/react-router";
import { aiCheckHead } from "@/marketing/heads";
import { AiCheckPage } from "@/marketing/tools/ai-check-page";

export const Route = createFileRoute("/en/ai-check")({
	head: aiCheckHead,
	component: AiCheckPage,
});
