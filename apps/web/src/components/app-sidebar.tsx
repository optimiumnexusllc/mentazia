import {
	IconBell,
	IconBriefcase,
	IconBuilding,
	IconBuildings,
	IconCertificate,
	IconChartBar,
	IconChartDots,
	IconChecklist,
	IconCloudBolt,
	IconCode,
	IconCoins,
	IconCpu,
	IconCreditCard,
	IconDashboard,
	IconFileText,
	IconFileTypePdf,
	IconFlask,
	IconKey,
	IconLayoutGrid,
	IconLifebuoy,
	IconLink,
	IconListDetails,
	IconMessages,
	IconMoodSmile,
	IconPalette,
	IconPlugConnected,
	IconRobot,
	IconRoute,
	IconSchool,
	IconShare,
	IconShoppingCart,
	IconSitemap,
	IconSpeakerphone,
	IconStethoscope,
	IconTarget,
	IconTrophy,
	IconUserSearch,
	IconUsers,
	IconWand,
	IconWebhook,
	IconWorldSearch,
	IconZoomQuestion,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { DeploymentMode, FeaturesConfig } from "@workspace/config/types";
import { brandLinkParams, orgLinkParams } from "@workspace/lib/app-urls";
import type { Brand } from "@workspace/lib/db/schema";

import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	useSidebar,
} from "@workspace/ui/components/sidebar";
import { DemoModePill } from "@/components/demo-mode-pill";
import { Logo } from "@/components/logo";
import { NavAppInfo } from "@/components/nav-app-info";
import { type NavGroup, type NavItem, NavMain } from "@/components/nav-main";
import { NavUser } from "@/components/nav-user";
import { useDeploymentFeatures } from "@/hooks/use-deployment-features";
import { useLooseRouteContext, useViewer } from "@/hooks/use-route-context";
import { adminNavItems } from "@/lib/admin-nav";
import type { OrganizationSummary } from "@/lib/organizations/types";
import type { ShellScope } from "@/lib/shell-scope";

export type AppSidebarProps = ShellScope;

function organizationGroups(
	organization: OrganizationSummary,
	features?: FeaturesConfig,
	mode?: DeploymentMode,
): NavGroup[] {
	const params = orgLinkParams(organization);
	// First, so an agency lands on all its clients at once; a client role sees only its own brands there.
	const agencyItems: NavItem[] = [
		{ title: "Portefeuille", link: { to: "/app/org/$org/portfolio", params }, icon: IconLayoutGrid },
	];
	if (organization.role !== "client") {
		agencyItems.push({ title: "Prospects", link: { to: "/app/org/$org/prospects", params }, icon: IconUserSearch });
	}
	const agency: NavGroup = { label: "Agence", items: agencyItems };
	if (organization.role === "client") return [agency];
	const items: NavItem[] = [
		{ title: "Organisation", link: { to: "/app/org/$org/settings", params }, icon: IconBriefcase, exact: true },
		{ title: "Marques", link: { to: "/app/org/$org/settings/brands", params }, icon: IconBuildings },
	];

	if (features?.teamInvites) {
		items.push({ title: "Équipe", link: { to: "/app/org/$org/settings/members", params }, icon: IconUsers });
	}

	if (features?.billing) {
		items.push({ title: "Facturation", link: { to: "/app/org/$org/settings/billing", params }, icon: IconCreditCard });
	}

	items.push(
		{ title: "Marque blanche", link: { to: "/app/org/$org/settings/white-label", params }, icon: IconPalette },
		{ title: "Notifications", link: { to: "/app/org/$org/settings/notifications", params }, icon: IconBell },
		{ title: "Clés API", link: { to: "/app/org/$org/settings/api-keys", params }, icon: IconKey },
		{ title: "Webhooks", link: { to: "/app/org/$org/settings/webhooks", params }, icon: IconWebhook },
		{ title: "Looker Studio", link: { to: "/app/org/$org/settings/looker-studio", params }, icon: IconChartDots },
	);

	const docs: NavItem[] = [
		{ title: "API", link: { to: "/app/org/$org/settings/api", params }, icon: IconCode },
		{ title: "MCP", link: { to: "/app/org/$org/settings/mcp", params }, icon: IconPlugConnected },
	];

	// The skill is Elmo's, and whitelabel deployments never point users at Elmo.
	if (mode !== "whitelabel") {
		docs.push({ title: "Skill", link: { to: "/app/org/$org/settings/skill", params }, icon: IconSchool });
	}

	return [agency, { label: "Paramètres de l’organisation", items }, { label: "Docs", items: docs }];
}

function brandGroups(organization: OrganizationSummary, brand: Brand): NavGroup[] {
	const params = brandLinkParams(organization, brand);
	const dashboard: NavItem[] = [
		{ title: "Vue d’ensemble", link: { to: "/app/org/$org/brand/$brand", params }, icon: IconDashboard, exact: true },
	];

	const extra: NavGroup[] = [];
	if (brand.onboarded) {
		dashboard.unshift({ title: "Kit GEO", link: { to: "/app/org/$org/brand/$brand/kit", params }, icon: IconRoute });
		extra.push(
			{
				label: "Mesurer",
				items: [
					{ title: "Visibilité", link: { to: "/app/org/$org/brand/$brand/visibility", params }, icon: IconChartBar },
					{
						title: "Part de voix",
						link: { to: "/app/org/$org/brand/$brand/share-of-voice", params },
						icon: IconSpeakerphone,
					},
					{ title: "Sentiment", link: { to: "/app/org/$org/brand/$brand/sentiment", params }, icon: IconMoodSmile },
					{ title: "Exactitude", link: { to: "/app/org/$org/brand/$brand/accuracy", params }, icon: IconChecklist },
					{ title: "Réponses", link: { to: "/app/org/$org/brand/$brand/responses", params }, icon: IconMessages },
					{
						title: "Requêtes générées",
						link: { to: "/app/org/$org/brand/$brand/query-fan-out", params },
						icon: IconSitemap,
					},
					{ title: "Citations", link: { to: "/app/org/$org/brand/$brand/citations", params }, icon: IconLink },
					{ title: "Achats IA", link: { to: "/app/org/$org/brand/$brand/shopping", params }, icon: IconShoppingCart },
					{ title: "Demande IA", link: { to: "/app/org/$org/brand/$brand/demand", params }, icon: IconZoomQuestion },
					{ title: "Revenus IA", link: { to: "/app/org/$org/brand/$brand/revenue", params }, icon: IconCoins },
				],
			},
			{
				label: "Agir",
				items: [
					{ title: "Opportunités", link: { to: "/app/org/$org/brand/$brand/opportunities", params }, icon: IconTarget },
					{ title: "Contenus", link: { to: "/app/org/$org/brand/$brand/content", params }, icon: IconFileText },
					{ title: "Laboratoire", link: { to: "/app/org/$org/brand/$brand/lab", params }, icon: IconFlask },
					{
						title: "Appliqué sur votre site",
						link: { to: "/app/org/$org/brand/$brand/applied", params },
						icon: IconWand,
					},
					{
						title: "Accompagnement GEO",
						link: { to: "/app/org/$org/brand/$brand/geo-services", params },
						icon: IconLifebuoy,
					},
				],
			},
			{
				label: "Site et trafic",
				items: [
					{
						title: "Audit technique",
						link: { to: "/app/org/$org/brand/$brand/site-audit", params },
						icon: IconStethoscope,
					},
					{
						title: "Référencement",
						link: { to: "/app/org/$org/brand/$brand/search-engines", params },
						icon: IconWorldSearch,
					},
					{ title: "Trafic IA", link: { to: "/app/org/$org/brand/$brand/ai-traffic", params }, icon: IconRobot },
					{ title: "Edge IA", link: { to: "/app/org/$org/brand/$brand/edge", params }, icon: IconCloudBolt },
				],
			},
			{
				label: "Rapports",
				items: [
					{
						title: "Rapport client",
						link: { to: "/app/org/$org/brand/$brand/client-report", params },
						icon: IconFileTypePdf,
					},
					{ title: "Étude de cas", link: { to: "/app/org/$org/brand/$brand/case-study", params }, icon: IconTrophy },
					{
						title: "Partage et rapports",
						link: { to: "/app/org/$org/brand/$brand/sharing", params },
						icon: IconShare,
					},
				],
			},
		);
	}

	const groups: NavGroup[] = [{ label: "Tableau de bord", items: dashboard }, ...extra];

	if (brand.onboarded) {
		groups.push({
			label: "Paramètres",
			items: [
				{ title: "Marque", link: { to: "/app/org/$org/brand/$brand/settings/brand", params }, icon: IconBuilding },
				{
					title: "Concurrents",
					link: { to: "/app/org/$org/brand/$brand/settings/competitors", params },
					icon: IconBuildings,
				},
				{
					title: "Prompts",
					link: { to: "/app/org/$org/brand/$brand/settings/prompts", params },
					icon: IconListDetails,
				},
				{ title: "Moteurs IA", link: { to: "/app/org/$org/brand/$brand/settings/llms", params }, icon: IconCpu },
				{
					title: "Badge GEO",
					link: { to: "/app/org/$org/brand/$brand/settings/badge", params },
					icon: IconCertificate,
				},
			],
		});
	}

	return groups;
}

export function AppSidebar({ section, organization, brand }: AppSidebarProps) {
	const { setOpenMobile } = useSidebar();
	const { isAdmin, hasReportAccess } = useViewer();
	const features = useDeploymentFeatures();
	const mode = useLooseRouteContext().clientConfig?.mode;
	// Reports are disabled entirely in cloud; hide the nav entry there.
	const reportsEnabled = features?.reportGeneration ?? true;

	// A gate page offers no destinations: every link would either 404 or bounce
	// the user straight back to the gate.
	const adminItems = section === "account" ? [] : adminNavItems({ isAdmin, hasReportAccess, reportsEnabled });

	const groups: NavGroup[] = [
		...(section === "brand" && organization && brand ? brandGroups(organization, brand) : []),
		...(section === "organization" && organization ? organizationGroups(organization, features, mode) : []),
		...(section === "admin" && adminItems.length > 0 ? [{ label: "Admin", items: adminItems }] : []),
	];
	const brandmark = (
		<>
			<Logo iconClassName="!size-5" />
			<div className="ml-auto group-data-[collapsible=icon]:hidden">
				<DemoModePill />
			</div>
		</>
	);

	return (
		<Sidebar variant="inset">
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						{/* On a gate page the mark still says whose product this is, but it
						    leads nowhere — /app would redirect right back here. */}
						{section === "account" ? (
							<div className="flex items-center gap-2 p-2">{brandmark}</div>
						) : (
							<SidebarMenuButton size="lg" render={<Link to="/app" onClick={() => setOpenMobile(false)} />}>
								{brandmark}
							</SidebarMenuButton>
						)}
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>
			<SidebarContent>
				<NavMain groups={groups} />
			</SidebarContent>
			<SidebarFooter>
				<NavUser showOrganizations={section !== "account"} adminItems={section === "admin" ? [] : adminItems} />
				<NavAppInfo />
			</SidebarFooter>
		</Sidebar>
	);
}
