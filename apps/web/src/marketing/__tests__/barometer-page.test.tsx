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
import { BarometerPage } from "../pages-proof";

async function render(enabled: boolean): Promise<string> {
	const rootRoute = createRootRouteWithContext<{ clientConfig: Partial<ClientConfig> }>()();
	const page = createRoute({
		getParentRoute: () => rootRoute,
		path: "/",
		component: () => <BarometerPage barometer={{ enabled, panels: [] }} />,
	});
	const router = createRouter({
		routeTree: rootRoute.addChildren([page]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
		context: { clientConfig: { mode: "cloud" } },
		isServer: true,
	});
	await router.load();
	return runWithLocale("fr", () =>
		renderToString(
			<QueryClientProvider client={new QueryClient()}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		),
	);
}

describe("the barometer page", () => {
	it("does not promise monthly readings while the barometer is switched off", async () => {
		const html = await render(false);
		expect(html).toContain("en préparation");
		expect(html).not.toContain("Chaque mois, nous posons");
		expect(html).not.toContain("dès qu’un mois de relevés");
	});

	it("describes the monthly readings once they run", async () => {
		const html = await render(true);
		expect(html).toContain("Chaque mois, nous posons");
		expect(html).toContain("dès qu’un mois de relevés");
	});
});
