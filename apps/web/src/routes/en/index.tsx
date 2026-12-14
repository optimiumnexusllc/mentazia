import { createFileRoute } from "@tanstack/react-router";
import { homeHead } from "@/marketing/heads";
import { HomePage } from "@/marketing/pages-main";
import { getPreferredCurrencyFn } from "@/server/currency-fn";

export const Route = createFileRoute("/en/")({
	loader: () => getPreferredCurrencyFn(),
	head: () => homeHead(),
	component: function Page() {
		return <HomePage initialCurrency={Route.useLoaderData()} />;
	},
});
