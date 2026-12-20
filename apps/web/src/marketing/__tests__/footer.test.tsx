import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRouteWithContext,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import type { ClientConfig } from "@workspace/config/types";
import { runWithLocale } from "@workspace/i18n/server";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarketingShell } from "../layout";

async function renderShell(mode: ClientConfig["mode"], locale: "fr" | "en" = "fr"): Promise<string> {
	const rootRoute = createRootRouteWithContext<{ clientConfig: Partial<ClientConfig> }>()();
	const page = createRoute({
		getParentRoute: () => rootRoute,
		path: "/",
		component: () => (
			<MarketingShell alternate={{ fr: "/", en: "/en" }}>
				<h1>Accueil</h1>
			</MarketingShell>
		),
	});
	const router = createRouter({
		routeTree: rootRoute.addChildren([page]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
		context: { clientConfig: { mode } },
		isServer: true,
	});
	await router.load();
	return runWithLocale(locale, () =>
		renderToString(
			<QueryClientProvider client={new QueryClient()}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		),
	);
}

// The footer's cookie preferences control: matches '<button type="button" hidden="" class="x">Préférences cookies</button>'.
const PREFERENCES = /<button type="button" hidden=""[^>]*>(?:Préférences cookies|Cookie Preferences)<\/button>/;

describe("the public site's footer", () => {
	it("offers to change cookie choices where consent is asked, shown once React runs the banner", async () => {
		expect(await renderShell("cloud")).toMatch(PREFERENCES);
		expect(await renderShell("demo", "en")).toMatch(PREFERENCES);
		expect(await renderShell("local")).not.toContain("Préférences cookies");
	});

	it("links the legal notice and the legal pages in the page's own language", async () => {
		const fr = await renderShell("cloud");
		expect(fr).toContain('href="https://app.mentazia.com/legal/legal-notice"');
		const en = await renderShell("cloud", "en");
		expect(en).toContain('href="https://app.mentazia.com/legal/privacy?lang=en"');
		expect(en).toContain("Legal Notice");
	});
});
