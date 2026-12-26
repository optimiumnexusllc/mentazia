import { createFileRoute } from "@tanstack/react-router";
import { BarometerPage } from "@/marketing/pages-proof";
import { barometerHead } from "@/marketing/proof-heads";
import { getPublicBarometerFn } from "@/server/barometer-fn";

export const Route = createFileRoute("/en/ai-barometer")({
	loader: () => getPublicBarometerFn(),
	head: () => barometerHead(),
	component: function Page() {
		return <BarometerPage barometer={Route.useLoaderData()} />;
	},
});
