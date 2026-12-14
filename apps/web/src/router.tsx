import * as Sentry from "@sentry/tanstackstart-react";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { redactSentryEvent } from "@workspace/lib/security/redact-url";
import { NotFoundPage } from "./components/not-found-page";
import * as TanstackQuery from "./integrations/tanstack-query/root-provider";
import { currentCspNonce } from "./lib/csp-nonce";
import { rememberViewerTimezone } from "./lib/viewer-timezone";
import { DefaultErrorComponent, DefaultPendingComponent } from "./router-default-components";
import { routeTree } from "./routeTree.gen";

// Raised by browsers and extensions rather than the app, and not actionable.
const BROWSER_NOISE = [
	"ResizeObserver loop limit exceeded",
	"ResizeObserver loop completed with undelivered notifications",
	/^Non-Error promise rejection captured with value: Object Not Found Matching Id/,
];

export const getRouter = () => {
	const rqContext = TanstackQuery.getContext();

	const router = createRouter({
		routeTree,
		// clientConfig and envValidation are provided by __root.tsx's beforeLoad
		context: rqContext,
		defaultPreload: "intent",
		defaultNotFoundComponent: NotFoundPage,
		defaultErrorComponent: DefaultErrorComponent,
		defaultPendingComponent: DefaultPendingComponent,
		defaultStaleTime: 30_000, // Cache loader data for 30s to avoid re-fetching on navigations
		// Every script TanStack renders carries it; the policy in server.ts allows only those.
		ssr: { nonce: currentCspNonce() || undefined },
	});

	if (!router.isServer && import.meta.env.VITE_SENTRY_DSN) {
		Sentry.init({
			dsn: import.meta.env.VITE_SENTRY_DSN,
			environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
			initialScope: { tags: { service: "web" } },
			integrations: [Sentry.tanstackRouterBrowserTracingIntegration(router)],
			tracesSampleRate: import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? 1,
			ignoreErrors: BROWSER_NOISE,
			// A share link's page has its token in the address bar.
			beforeSend: (event) => redactSentryEvent(event),
			beforeSendTransaction: (event) => redactSentryEvent(event),
		});
	}

	if (!router.isServer) rememberViewerTimezone();

	setupRouterSsrQueryIntegration({ router, queryClient: rqContext.queryClient });

	return router;
};
