import { createFileRoute } from "@tanstack/react-router";
import { pricingHead } from "@/marketing/heads";
import { PricingPage } from "@/marketing/pages-main";
import { getPreferredCurrencyFn } from "@/server/currency-fn";

export const Route = createFileRoute("/en/pricing")({
	loader: () => getPreferredCurrencyFn(),
	head: () => pricingHead(),
	component: function Page() {
		return <PricingPage initialCurrency={Route.useLoaderData()} />;
	},
});
