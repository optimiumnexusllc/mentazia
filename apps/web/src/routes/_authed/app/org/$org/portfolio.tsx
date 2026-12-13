import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { PortfolioView } from "@/components/portfolio/portfolio-view";
import { useOrganization } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { getPortfolioFn } from "@/server/portfolio-fn";

export const Route = createFileRoute("/_authed/app/org/$org/portfolio")({
	staticData: { shell: "organization", crumb: "Portefeuille" },
	loader: ({ context }) => getPortfolioFn({ data: { organizationId: context.organization.id } }),
	head: pageHead({
		title: "Portefeuille",
		description: "Toutes les marques clientes d’un coup : visibilité, alertes, Kit GEO et connexions.",
	}),
	component: PortfolioPage,
});

function PortfolioPage() {
	const portfolio = Route.useLoaderData();
	const organization = useOrganization();
	return (
		<div className="space-y-6">
			<div className="space-y-1">
				<h1 className="text-3xl font-bold">{tl("Portefeuille", "Portfolio")}</h1>
				<p className="text-muted-foreground">
					{tl(
						"Toutes vos marques clientes, les plus à risque en premier. Les chiffres couvrent les 7 derniers jours, comparés aux 7 précédents.",
						"All your client brands, riskiest first. Figures cover the last 7 days, compared with the 7 before.",
					)}
				</p>
			</div>
			<PortfolioView portfolio={portfolio} organization={organization} />
		</div>
	);
}
