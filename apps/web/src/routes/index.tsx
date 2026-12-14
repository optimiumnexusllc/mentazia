import { createFileRoute, redirect } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { buttonVariants } from "@workspace/ui/components/button";
import FullPageCard from "@/components/full-page-card";
import { attributionParams } from "@/lib/attribution";
import { getSession } from "@/lib/auth/session";
import { entryRouteForVisitor } from "@/lib/entry-route";
import { homeHead } from "@/marketing/heads";
import { HomePage as MarketingHomePage } from "@/marketing/pages-main";
import { getPreferredCurrencyFn } from "@/server/currency-fn";

const currentHost = createIsomorphicFn()
	.server(() => getRequestHeaders().get("host") ?? "")
	.client(() => window.location.host);

export const Route = createFileRoute("/")({
	validateSearch: (search: Record<string, unknown>) => ({
		redirect: typeof search.redirect === "string" ? search.redirect : undefined,
		...attributionParams(search),
	}),
	beforeLoad: async ({ context, search }) => {
		// On the public site's own host, "/" is the marketing home page.
		const siteHost = context.clientConfig?.siteHost;
		if (siteHost && currentHost() === siteHost) return { site: true as const, session: null };

		const session = await getSession();

		if (session) {
			throw redirect({ to: "/app" });
		}

		const entryRoute = entryRouteForVisitor(context.clientConfig);
		if (entryRoute) {
			throw redirect({
				to: entryRoute,
				search: {
					...(search.redirect ? { returnTo: search.redirect } : {}),
					...attributionParams(search),
				},
			});
		}

		return { site: false as const, session };
	},
	loader: ({ context }) => (context.site ? getPreferredCurrencyFn() : undefined),
	head: ({ match }) => (match.context.site ? homeHead() : {}),
	component: IndexPage,
});

function IndexPage() {
	const { site } = Route.useRouteContext();
	const currency = Route.useLoaderData();
	return site ? <MarketingHomePage initialCurrency={currency} /> : <HomePage />;
}

function HomePage() {
	const { redirect: redirectParam } = Route.useSearch();

	const loginUrl = "/auth/login";
	const signInUrl = redirectParam ? `${loginUrl}?returnTo=${encodeURIComponent(redirectParam)}` : loginUrl;

	return (
		<FullPageCard className="">
			<a href={signInUrl} className={buttonVariants({})}>
				Se connecter
			</a>
		</FullPageCard>
	);
}
