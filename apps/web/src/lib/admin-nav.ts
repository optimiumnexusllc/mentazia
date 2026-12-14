import {
	IconBarrierBlock,
	IconCertificate,
	IconChartBar,
	IconCreditCard,
	IconLifebuoy,
	IconMail,
	IconPlugConnected,
	IconReport,
	IconReportMoney,
	IconServer,
	IconShieldLock,
	IconTable,
	IconTimeline,
	IconTool,
	IconUsers,
	IconWallet,
} from "@tabler/icons-react";
import type { NavItem } from "@/components/nav-main";

export function adminNavItems({
	isAdmin,
	hasReportAccess,
	reportsEnabled,
}: {
	isAdmin: boolean;
	hasReportAccess: boolean;
	reportsEnabled: boolean;
}): NavItem[] {
	const reports: NavItem = { title: "Rapports", link: { to: "/reports" }, icon: IconReport };

	if (!isAdmin) return hasReportAccess && reportsEnabled ? [reports] : [];

	return [
		{ title: "Marques", link: { to: "/admin" }, icon: IconTable },
		...(reportsEnabled ? [reports] : []),
		{ title: "Utilisateurs", link: { to: "/admin/users" }, icon: IconUsers },
		{ title: "Tâches", link: { to: "/admin/workflows" }, icon: IconTimeline },
		{ title: "Leads", link: { to: "/admin/leads" }, icon: IconMail },
		{ title: "Accompagnement", link: { to: "/admin/services" }, icon: IconLifebuoy },
		{ title: "Outils", link: { to: "/admin/tools" }, icon: IconTool },
		{ title: "Études de cas", link: { to: "/admin/case-studies" }, icon: IconCertificate },
		{ title: "Baromètre", link: { to: "/admin/barometer" }, icon: IconChartBar },
		{ title: "Intégrations", link: { to: "/admin/integrations" }, icon: IconPlugConnected },
		{ title: "Paiements › Configuration", link: { to: "/admin/billing" }, icon: IconCreditCard },
		{ title: "Paiements › Suivi", link: { to: "/admin/billing/suivi" }, icon: IconReportMoney },
		{ title: "Paiements › Mobile money", link: { to: "/admin/billing/mobile-money" }, icon: IconWallet },
		{ title: "Maintenance", link: { to: "/admin/maintenance" }, icon: IconBarrierBlock },
		{ title: "Instance", link: { to: "/admin/instance" }, icon: IconServer },
		{ title: "Journal de sécurité", link: { to: "/admin/security" }, icon: IconShieldLock },
	];
}
