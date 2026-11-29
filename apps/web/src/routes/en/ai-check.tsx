import { createFileRoute } from "@tanstack/react-router";
import { AiCheckPage, aiCheckHead } from "@/marketing/tools/ai-check-page";

export const Route = createFileRoute("/en/ai-check")({
	head: aiCheckHead,
	component: AiCheckPage,
});
