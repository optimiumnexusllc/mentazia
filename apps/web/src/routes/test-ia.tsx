import { createFileRoute } from "@tanstack/react-router";
import { AiCheckPage, aiCheckHead } from "@/marketing/tools/ai-check-page";

export const Route = createFileRoute("/test-ia")({
	head: aiCheckHead,
	component: AiCheckPage,
});
