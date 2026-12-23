import type { Decorator } from "@storybook/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "../src/styles.css";

// The app reads its language from <html lang>, which the server renders. Storybook has no server,
// so every story is pinned to English: its expectations then never depend on the machine's browser.
document.documentElement.lang = "en";

const queryClients = new Map<string, QueryClient>();

function queryClientFor(storyId: string): QueryClient {
	const existing = queryClients.get(storyId);
	if (existing) return existing;

	const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
	queryClients.set(storyId, client);
	return client;
}

const withQueryClient: Decorator = (Story, context) => (
	<QueryClientProvider client={queryClientFor(context.id)}>
		<Story />
	</QueryClientProvider>
);

export const decorators: Decorator[] = [withQueryClient];
