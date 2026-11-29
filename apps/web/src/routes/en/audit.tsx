import { createFileRoute } from "@tanstack/react-router";
import { auditHead, PublicAuditPage } from "@/marketing/tools/audit-page";

export const Route = createFileRoute("/en/audit")({
	head: auditHead,
	component: PublicAuditPage,
});
