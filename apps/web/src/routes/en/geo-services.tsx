import { createFileRoute } from "@tanstack/react-router";
import { servicesHead } from "@/marketing/heads";
import { GeoServicesPage } from "@/marketing/pages-services";
import { getPreferredCurrencyFn } from "@/server/currency-fn";

export const Route = createFileRoute("/en/geo-services")({
	loader: () => getPreferredCurrencyFn(),
	head: () => servicesHead(),
	component: function Page() {
		return <GeoServicesPage initialCurrency={Route.useLoaderData()} />;
	},
});
