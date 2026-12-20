import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	HeadContent,
	Outlet,
	Scripts,
} from "@tanstack/react-router";
import { createRequestHandler, defaultRenderHandler } from "@tanstack/react-router/ssr/server";
import { describe, expect, it } from "vitest";
import { PRIVATE_META, STATIC_META, servePublicPage } from "../static-html";

const NONCE = "bm9uY2Utb2YtdGhlLXRlc3Q=";

/** A page rendered as TanStack renders it in production: every head tag carries the request's CSP nonce. */
async function renderPage(path: string, meta: ReadonlyArray<{ name: string; content: string }>): Promise<Response> {
	const rootRoute = createRootRoute({
		head: () => ({
			meta: [{ title: "Tarifs · Mentazia" }, ...meta],
			links: [{ rel: "modulepreload", href: "/assets/app-billing.js" }],
			scripts: [
				{ type: "application/ld+json", children: '{"@type":"Organization"}' },
				{ type: "module", src: "/assets/main.js" },
			],
		}),
		component: () => (
			<html lang="fr">
				<head>
					<HeadContent />
				</head>
				<body>
					<Outlet />
					<Scripts />
				</body>
			</html>
		),
	});
	const page = createRoute({ getParentRoute: () => rootRoute, path, component: () => <h1>Tarifs</h1> });
	const handler = createRequestHandler({
		request: new Request(`https://www.mentazia.com${path}`),
		createRouter: () =>
			createRouter({
				routeTree: rootRoute.addChildren([page]),
				history: createMemoryHistory({ initialEntries: [path] }),
				ssr: { nonce: NONCE },
				isServer: true,
			}),
	});
	return handler(defaultRenderHandler);
}

const SITE = { servesSite: true, staticPages: true, staticPolicy: "script-src 'self' 'sha256-x'" };

describe("a public page rendered with a CSP nonce", () => {
	it("is sent without the app's scripts, cached briefly and under the static policy", async () => {
		const rendered = await renderPage("/tarifs", [STATIC_META]);
		const response = await servePublicPage(new Request("https://www.mentazia.com/tarifs"), rendered, SITE);
		const html = await response.text();
		expect(html).toContain("<h1>Tarifs</h1>");
		expect(html).not.toContain('type="module"');
		expect(html).not.toContain("modulepreload");
		expect(html).not.toContain("$_TSR");
		expect(html).not.toContain(STATIC_META.name);
		expect(html).toContain('type="application/ld+json"');
		// Cached for everyone: the request's nonce must not make each copy unique.
		expect(html).not.toContain(NONCE);
		expect(response.headers.get("cache-control")).toBe("public, max-age=300, stale-while-revalidate=600");
		expect(response.headers.get("content-security-policy")).toBe(SITE.staticPolicy);
	});

	it("showing one visitor's own result is never kept by a shared cache", async () => {
		const rendered = await renderPage("/audit", [STATIC_META, PRIVATE_META]);
		const response = await servePublicPage(new Request("https://www.mentazia.com/audit"), rendered, SITE);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.text()).not.toContain(PRIVATE_META.name);
	});
});
