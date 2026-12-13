/** An in-memory site for tests: unknown URLs answer 404. */

import type { FetchedPage, SafeFetchOptions } from "../site-audit/safe-fetch";

export type Route = { status?: number; body: string; headers?: Record<string, string> };

export function fakeFetcher(routes: Record<string, Route>) {
	const calls: string[] = [];
	const fetcher = async (url: URL, _options?: SafeFetchOptions): Promise<FetchedPage | null> => {
		calls.push(url.toString());
		const route = routes[url.toString()];
		if (!route) return { url: url.toString(), status: 404, headers: new Headers(), body: "Not found", elapsedMs: 1 };
		return {
			url: url.toString(),
			status: route.status ?? 200,
			headers: new Headers(route.headers ?? {}),
			body: route.body,
			elapsedMs: 1,
		};
	};
	return { fetcher, calls };
}
