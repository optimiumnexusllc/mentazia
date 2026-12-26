/**
 * Laboratoire: test a page before publishing it (simulated search), follow questions
 * as personas and in conversations, read what communities cited by AI say, and set alerts.
 */

import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { AlertsTab } from "@/components/lab/alerts-tab";
import { CommunitiesTab } from "@/components/lab/communities-tab";
import { ConversationsTab } from "@/components/lab/conversations-tab";
import { LabTestTab } from "@/components/lab/lab-test-tab";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";

const TABS = ["test", "personas", "communities", "alerts"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/lab")({
	staticData: { crumb: "Laboratoire" },
	validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
		tab: TABS.includes(search.tab as Tab) ? (search.tab as Tab) : undefined,
	}),
	head: pageHead({
		description:
			"Testez une page avant de la publier, suivez vos questions par persona, veillez sur les communautés et réglez vos alertes.",
	}),
	component: LabPage,
});

function LabPage() {
	const brandId = useBrandId();
	const navigate = Route.useNavigate();
	const tab: Tab = Route.useSearch().tab ?? "test";
	return (
		<PageHeader
			title="Laboratoire"
			subtitle={tl(
				"Anticipez : testez un contenu avant de le publier, suivez vos questions selon les profils, et soyez prévenu quand quelque chose bouge.",
				"Look ahead: test content before you publish it, follow your questions by profile, and be told when something moves.",
			)}
		>
			<Tabs
				value={tab}
				onValueChange={(value) => navigate({ search: { tab: value as Tab }, replace: true })}
				className="gap-4"
			>
				<TabsList className="max-w-full justify-start overflow-x-auto">
					<TabsTrigger value="test">{tl("Test de contenu", "Content Test")}</TabsTrigger>
					<TabsTrigger value="personas">{tl("Personas et conversations", "Personas and Conversations")}</TabsTrigger>
					<TabsTrigger value="communities">{tl("Communautés", "Communities")}</TabsTrigger>
					<TabsTrigger value="alerts">{tl("Alertes", "Alerts")}</TabsTrigger>
				</TabsList>
				<TabsContent value="test">
					<LabTestTab brandId={brandId} />
				</TabsContent>
				<TabsContent value="personas">
					<ConversationsTab brandId={brandId} />
				</TabsContent>
				<TabsContent value="communities">
					<CommunitiesTab brandId={brandId} />
				</TabsContent>
				<TabsContent value="alerts">
					<AlertsTab brandId={brandId} />
				</TabsContent>
			</Tabs>
		</PageHeader>
	);
}
