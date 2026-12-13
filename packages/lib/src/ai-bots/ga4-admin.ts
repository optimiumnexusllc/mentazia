/** The websites a GA4 property measures, from the Admin API's web data streams. */

import { accessToken, GoogleError, type ServiceAccount } from "../search-engines/google";
import { streamHost } from "../search-engines/site-verification";

const ADMIN_API = "https://analyticsadmin.googleapis.com/v1beta";
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const PAGE_SIZE = 200;
const MAX_PAGES = 5;
const TIMEOUT_MS = 20_000;

interface DataStreamsPage {
	dataStreams?: Array<{ type?: string; webStreamData?: { defaultUri?: string } }>;
	nextPageToken?: string;
	error?: { message?: string };
}

export function webStreamHosts(page: DataStreamsPage): string[] {
	return (page.dataStreams ?? [])
		.filter((stream) => stream.type === "WEB_DATA_STREAM")
		.map((stream) => streamHost(stream.webStreamData?.defaultUri ?? ""))
		.filter((host): host is string => host !== null);
}

async function streamsPage(
	property: string,
	token: string,
	pageToken: string | undefined,
	fetcher: typeof fetch,
): Promise<DataStreamsPage> {
	const url = new URL(`${ADMIN_API}/properties/${property}/dataStreams`);
	url.searchParams.set("pageSize", String(PAGE_SIZE));
	if (pageToken) url.searchParams.set("pageToken", pageToken);
	const response = await fetcher(url, {
		headers: { authorization: `Bearer ${token}` },
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	const json = (await response.json().catch(() => ({}))) as DataStreamsPage;
	if (!response.ok) throw new GoogleError(response.status, json.error?.message ?? `HTTP ${response.status}`);
	return json;
}

export async function ga4WebStreamHosts(
	account: ServiceAccount,
	property: string,
	fetcher: typeof fetch = fetch,
): Promise<string[]> {
	const token = await accessToken(account, fetcher, SCOPE);
	const collect = async (pageToken: string | undefined, pagesLeft: number): Promise<string[]> => {
		const page = await streamsPage(property, token, pageToken, fetcher);
		const hosts = webStreamHosts(page);
		return page.nextPageToken && pagesLeft > 1
			? [...hosts, ...(await collect(page.nextPageToken, pagesLeft - 1))]
			: hosts;
	};
	return collect(undefined, MAX_PAGES);
}

export interface Ga4PropertySummary {
	property: string;
	displayName: string;
}

interface AccountSummariesPage {
	accountSummaries?: Array<{ propertySummaries?: Array<{ property?: string; displayName?: string }> }>;
	nextPageToken?: string;
	error?: { message?: string };
}

export function propertySummaries(page: AccountSummariesPage): Ga4PropertySummary[] {
	return (page.accountSummaries ?? []).flatMap((account) =>
		(account.propertySummaries ?? [])
			.filter((summary) => typeof summary.property === "string")
			.map((summary) => ({ property: summary.property as string, displayName: summary.displayName ?? "" })),
	);
}

/** The GA4 properties the service account can read (first page of accountSummaries.list). */
export async function ga4Properties(
	account: ServiceAccount,
	fetcher: typeof fetch = fetch,
): Promise<Ga4PropertySummary[]> {
	const token = await accessToken(account, fetcher, SCOPE);
	const url = new URL(`${ADMIN_API}/accountSummaries`);
	url.searchParams.set("pageSize", String(PAGE_SIZE));
	const response = await fetcher(url, {
		headers: { authorization: `Bearer ${token}` },
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	const json = (await response.json().catch(() => ({}))) as AccountSummariesPage;
	if (!response.ok) throw new GoogleError(response.status, json.error?.message ?? `HTTP ${response.status}`);
	return propertySummaries(json);
}
