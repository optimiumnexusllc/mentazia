/**
 * Example answers of every external API Mentazia reads, taken from each provider's official documentation
 * (URL above each). Where the documentation lists fields without a full example, the example is built from
 * that field list and says so; values are the documentation's own where it gives them.
 */

// https://docs.dataforseo.com/v3/appendix/user_data/
export const dfsUserData = {
	version: "0.1.20250526",
	status_code: 20000,
	status_message: "Ok.",
	time: "0.0745 sec.",
	cost: 0,
	tasks_count: 1,
	tasks_error: 0,
	tasks: [
		{
			id: "05261405-1535-0216-0000-2b3f0b8b0b2e",
			status_code: 20000,
			status_message: "Ok.",
			time: "0.0128 sec.",
			cost: 0,
			result_count: 1,
			path: ["v3", "appendix", "user_data"],
			data: { api: "appendix", function: "user_data" },
			result: [
				{
					login: "support@dataforseo.com",
					timezone: "Europe/Kiev",
					rates: { limits: { day: { serp: 0 } } },
					money: { total: 1, balance: -3809.628325, limits: { day: { total: 0 } } },
					backlinks_subscription_expiry_date: "2050-01-01 00:00:00 +00:00",
					llm_mentions_subscription_expiry_date: "2026-02-28 14:01:38 +00:00",
				},
			],
		},
	],
};

// https://docs.dataforseo.com/v3/backlinks/summary/live/
export const dfsBacklinksSummary = {
	status_code: 20000,
	status_message: "Ok.",
	tasks: [
		{
			status_code: 20000,
			status_message: "Ok.",
			result: [
				{
					target: "forbes.com",
					first_seen: "2018-12-23 12:00:00 +00:00",
					lost_date: null,
					rank: 94,
					backlinks: 34584627,
					backlinks_spam_score: 2,
					crawled_pages: 1734823,
					broken_backlinks: 1066325,
					broken_pages: 63862,
					referring_domains: 231218,
					referring_domains_nofollow: 41548,
					referring_main_domains: 186046,
					referring_main_domains_nofollow: 34262,
				},
			],
		},
	],
};

// https://docs.dataforseo.com/v3/serp/google/organic/live/advanced/ (item types and fields from the result table)
export const dfsSerpWithOverview = {
	status_code: 20000,
	status_message: "Ok.",
	tasks: [
		{
			status_code: 20000,
			status_message: "Ok.",
			result: [
				{
					keyword: "banque en ligne senegal",
					items: [
						{
							type: "ai_overview",
							rank_group: 1,
							rank_absolute: 1,
							asynchronous_ai_overview: true,
							items: [
								{
									type: "ai_overview_element",
									position: 1,
									title: null,
									text: "Plusieurs banques proposent un compte en ligne au Sénégal…",
									references: [
										{
											type: "ai_overview_reference",
											source: "Exemple Banque",
											domain: "exemple-banque.sn",
											url: "https://www.exemple-banque.sn/compte-en-ligne",
											title: "Compte en ligne",
											text: "Ouvrez un compte en ligne en dix minutes.",
										},
									],
								},
							],
							references: [
								{
									type: "ai_overview_reference",
									source: "Concurrent",
									domain: "concurrent.sn",
									url: "https://concurrent.sn/offres",
									title: "Offres",
									text: "…",
								},
							],
						},
						{
							type: "organic",
							rank_group: 1,
							rank_absolute: 2,
							domain: "www.concurrent.sn",
							url: "https://www.concurrent.sn/",
							title: "Concurrent",
						},
						{
							type: "organic",
							rank_group: 2,
							rank_absolute: 3,
							domain: "www.exemple-banque.sn",
							url: "https://www.exemple-banque.sn/",
							title: "Exemple Banque",
						},
					],
				},
			],
		},
	],
};

// https://docs.dataforseo.com/v3/appendix/errors/
export const dfsErrors = {
	unauthorized: { status_code: 40100, status_message: "You are not authorized to access this resource." },
	engineFailure: { taskStatus: 40101, status_message: "Internal SE Server Error." },
	noResults: { taskStatus: 40102, status_message: "No Search Results." },
	payment: { status_code: 40200, status_message: "Payment Required." },
	rateLimit: { status_code: 40202, status_message: "Rate-limit per minute exceeded." },
	notActivated: {
		status_code: 40204,
		status_message: "Access denied. Visit Plans and Subscriptions to activate your subscription.",
	},
	ipNotWhitelisted: { status_code: 40207, status_message: "Access denied. Your IP is not whitelisted." },
	insufficientFunds: { status_code: 40210, status_message: "Insufficient funds." },
	invalidField: { status_code: 40501, status_message: "Invalid Field: 'location_code'." },
};

// https://developers.google.com/webmaster-tools/v1/sites/list and the sites resource
export const gscSites = {
	siteEntry: [
		{ siteUrl: "sc-domain:exemple-banque.sn", permissionLevel: "siteRestrictedUser" },
		{ siteUrl: "https://www.exemple-banque.sn/", permissionLevel: "siteFullUser" },
	],
};

// https://developers.google.com/webmaster-tools/v1/searchanalytics/query
export const gscAnalytics = {
	rows: [
		{ keys: ["banque en ligne"], clicks: 120, impressions: 4200, ctr: 0.028571428571428571, position: 7.4523 },
		{ keys: ["compte courant dakar"], clicks: 31, impressions: 610, ctr: 0.05081967213114754, position: 3.1 },
	],
	responseAggregationType: "byProperty",
};

// https://developers.google.com/webmaster-tools/v1/urlInspection.index/UrlInspectionResult
export const gscInspection = {
	inspectionResult: {
		inspectionResultLink: "https://search.google.com/search-console/inspect?resource_id=sc-domain:exemple-banque.sn",
		indexStatusResult: {
			sitemap: ["https://www.exemple-banque.sn/sitemap.xml"],
			referringUrls: [],
			verdict: "PASS",
			coverageState: "Submitted and indexed",
			robotsTxtState: "ALLOWED",
			indexingState: "INDEXING_ALLOWED",
			lastCrawlTime: "2026-11-30T08:15:23Z",
			pageFetchState: "SUCCESSFUL",
			googleCanonical: "https://www.exemple-banque.sn/",
			userCanonical: "https://www.exemple-banque.sn/",
			crawledAs: "MOBILE",
		},
	},
};

// https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/RunReportResponse
// (date dimension "formatted as YYYYMMDD": https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema)
export const ga4Report = {
	dimensionHeaders: [{ name: "date" }, { name: "sessionSource" }],
	metricHeaders: [
		{ name: "sessions", type: "TYPE_INTEGER" },
		{ name: "keyEvents", type: "TYPE_INTEGER" },
		{ name: "totalRevenue", type: "TYPE_CURRENCY" },
	],
	rows: [
		{
			dimensionValues: [{ value: "20261201" }, { value: "chatgpt.com" }],
			metricValues: [{ value: "14" }, { value: "2" }, { value: "35000" }],
		},
		{
			dimensionValues: [{ value: "20261201" }, { value: "perplexity.ai" }],
			metricValues: [{ value: "3" }, { value: "0" }, { value: "0" }],
		},
	],
	rowCount: 2,
	metadata: { currencyCode: "XOF", timeZone: "Africa/Dakar" },
	kind: "analyticsData#runReport",
};

// https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/properties.dataStreams
export const ga4DataStreams = {
	dataStreams: [
		{
			name: "properties/123456789/dataStreams/987654",
			type: "WEB_DATA_STREAM",
			displayName: "Site",
			createTime: "2024-03-01T10:00:00.000Z",
			updateTime: "2024-03-01T10:00:00.000Z",
			webStreamData: { measurementId: "G-ABCDE12345", defaultUri: "https://www.exemple-banque.sn" },
		},
		{
			name: "properties/123456789/dataStreams/111",
			type: "ANDROID_APP_DATA_STREAM",
			displayName: "App",
			androidAppStreamData: { firebaseAppId: "1:2:android:3", packageName: "sn.exemple" },
		},
	],
};

// https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/accountSummaries/list
export const ga4AccountSummaries = {
	accountSummaries: [
		{
			name: "accountSummaries/100",
			account: "accounts/100",
			displayName: "Exemple Banque",
			propertySummaries: [
				{
					property: "properties/123456789",
					displayName: "Site public",
					propertyType: "PROPERTY_TYPE_ORDINARY",
					parent: "accounts/100",
					canEdit: false,
				},
			],
		},
	],
};

// Bing Webmaster API, JSON endpoint (WCF wraps each answer in "d"); fields from the class reference:
// https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.site?view=bing-webmaster-dotnet
export const bingUserSites = {
	d: [
		{
			__type: "Site:#Microsoft.Bing.Webmaster.Api",
			AuthenticationCode: "ABC",
			DnsVerificationCode: "DEF",
			IsVerified: true,
			Url: "https://www.exemple-banque.sn/",
		},
		{
			__type: "Site:#Microsoft.Bing.Webmaster.Api",
			AuthenticationCode: "GHI",
			DnsVerificationCode: "JKL",
			IsVerified: false,
			Url: "https://staging.exemple-banque.sn/",
		},
	],
};

// https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.querystats?view=bing-webmaster-dotnet
export const bingQueryStats = {
	d: [
		{
			__type: "QueryStats:#Microsoft.Bing.Webmaster.Api",
			AvgClickPosition: 3,
			AvgImpressionPosition: 4,
			Clicks: 5,
			Date: "/Date(1795996800000)/",
			Impressions: 100,
			Query: "banque en ligne",
		},
		{
			__type: "QueryStats:#Microsoft.Bing.Webmaster.Api",
			AvgClickPosition: 2,
			AvgImpressionPosition: 2,
			Clicks: 3,
			Date: "/Date(1796601600000-0800)/",
			Impressions: 100,
			Query: "banque en ligne",
		},
		{
			__type: "QueryStats:#Microsoft.Bing.Webmaster.Api",
			AvgClickPosition: 1,
			AvgImpressionPosition: 1,
			Clicks: 9,
			Date: "/Date(1609459200000)/",
			Impressions: 9,
			Query: "ancienne requête",
		},
	],
};

// https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.crawlstats?view=bing-webmaster-dotnet
export const bingCrawlStats = {
	d: [
		{
			AllOtherCodes: 0,
			BlockedByRobotsTxt: 2,
			Code2xx: 300,
			Code301: 4,
			Code302: 1,
			Code4xx: 3,
			Code5xx: 0,
			ConnectionTimeout: 0,
			ContainsMalware: 0,
			CrawledPages: 310,
			CrawlErrors: 3,
			Date: "/Date(1796515200000)/",
			DnsFailures: 0,
			InIndex: 250,
			InLinks: 1200,
		},
		{
			AllOtherCodes: 0,
			BlockedByRobotsTxt: 2,
			Code2xx: 280,
			Code301: 4,
			Code302: 1,
			Code4xx: 5,
			Code5xx: 1,
			ConnectionTimeout: 0,
			ContainsMalware: 0,
			CrawledPages: 290,
			CrawlErrors: 6,
			Date: "/Date(1796428800000)/",
			DnsFailures: 0,
			InIndex: 248,
			InLinks: 1190,
		},
	],
};

// https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.linkcounts?view=bing-webmaster-dotnet
export const bingLinkCounts = {
	d: {
		Links: [
			{ Count: 12, Url: "https://www.exemple-banque.sn/tarifs" },
			{ Count: 40, Url: "https://www.exemple-banque.sn/" },
		],
		TotalPages: 1,
	},
};

// https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.urlinfo?view=bing-webmaster-dotnet
export const bingUrlInfo = {
	d: {
		AnchorCount: 3,
		DiscoveryDate: "/Date(1700000000000)/",
		DocumentSize: 20480,
		HttpStatus: 200,
		IsPage: true,
		LastCrawledDate: "/Date(1796515200000-0000)/",
		TotalChildUrlCount: 0,
		Url: "https://www.exemple-banque.sn/",
	},
};

// https://cloro.com/docs/api-reference/endpoint/get-credits.md
export const cloroCredits = { remaining: 48209.9, perCycle: 1562500, cycleResetsAt: "2026-08-10T17:35:27.000Z" };

// https://cloro.com/docs/api-reference/endpoint/countries.md
export const cloroCountries = ["US", "GB", "CA", "AU", "DE"];

// https://cloro.com/docs/api-reference/endpoint/get-task-status.md, items from
// https://cloro.com/docs/api-reference/endpoint/chatgpt/sources.md and .../chatgpt/citation-pills.md
export const cloroCompletedTask = {
	task: {
		id: "tsk_01J",
		taskType: "CHATGPT",
		status: "COMPLETED",
		priority: 0,
		createdAt: "2026-12-01T10:00:00.000Z",
		latencyMs: 41000,
		idempotencyKey: null,
	},
	credits: { creditsToCharge: 5, creditsCharged: 5 },
	response: {
		model: "gpt-5-3",
		text: "Here are some of the best AI apps available today.",
		sources: [
			{
				position: 1,
				url: "https://www.top10.com/best-lists/best-ai-apps?utm_source=chatgpt.com",
				label: "Top 10 Best AI Apps in 2025",
				description: "A guide to AI applications available today",
				footnote: false,
				datePublished: "May 22, 2025",
			},
		],
		citationPills: [
			{
				label: "Top 10 Best AI Apps in 2025",
				citationPillId: 0,
				url: "https://www.top10.com/best-lists/best-ai-apps",
				domain: "top10.com",
				description: "A guide to AI applications available today",
				position: 1,
				type: "searchResult",
				datePublished: "2025-01-15",
			},
		],
		entities: [],
	},
};

// https://resend.com/docs/api-reference/domains/list-domains
export const resendDomains = {
	object: "list",
	has_more: false,
	data: [
		{
			id: "d91cd9bd-1176-453e-8fc1-35364d380206",
			name: "example.com",
			status: "not_started",
			created_at: "2026-04-26 20:21:26.347412+00",
			region: "us-east-1",
			open_tracking: true,
			click_tracking: false,
			capabilities: { sending: "enabled", receiving: "disabled" },
		},
	],
};

// https://docs.stripe.com/api/prices/list
export const stripePrices = {
	object: "list",
	url: "/v1/prices",
	has_more: false,
	data: [
		{
			id: "price_1MoBy5LkdIwHu7ixZhnattbh",
			object: "price",
			active: true,
			billing_scheme: "per_unit",
			created: 1679431181,
			currency: "usd",
			custom_unit_amount: null,
			livemode: false,
			lookup_key: null,
			metadata: {},
			nickname: null,
			product: "prod_NZKdYqrwEYx6iK",
			recurring: { interval: "month", interval_count: 1, trial_period_days: null, usage_type: "licensed" },
			tax_behavior: "unspecified",
			tiers_mode: null,
			transform_quantity: null,
			type: "recurring",
			unit_amount: 1000,
			unit_amount_decimal: "1000",
		},
	],
};

// https://datatracker.ietf.org/doc/html/draft-meunier-http-message-signatures-directory (Appendix A.1)
export const signatureDirectory = {
	keys: [
		{
			kty: "OKP",
			crv: "Ed25519",
			kid: "NFcWBst6DXG-N35nHdzMrioWntdzNZghQSkjHNMMSjw",
			x: "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs",
			use: "sig",
			nbf: 1712793600,
			exp: 1715385600,
		},
	],
};

// https://openai.com/gptbot.json
export const openAiRanges = {
	creationTime: "2026-12-01T00:00:00.000000",
	prefixes: [{ ipv4Prefix: "132.196.86.0/24" }, { ipv4Prefix: "172.182.202.0/25" }],
};

// https://developers.google.com/static/crawling/ipranges/common-crawlers.json
export const googleRanges = {
	creationTime: "2026-12-09T15:55:39.000000",
	prefixes: [{ ipv6Prefix: "2001:4860:4801:10::/64" }, { ipv4Prefix: "66.249.64.0/27" }],
};

// https://claude.com/crawling/bots.json
export const anthropicRanges = {
	creationTime: "2026-10-20T00:00:00Z",
	prefixes: [{ ipv4Prefix: "216.73.216.0/22" }, { ipv4Prefix: "34.162.230.222/32" }],
};

// https://developer.amazon.com/amazonbot/ip-addresses/ (a JSON block shown inside the HTML page)
export const amazonRangesHtml = `<html><body><pre>{
  &quot;creationTime&quot;: &quot;2026-11-01&quot;,
  &quot;prefixes&quot;: [ { &quot;ip_prefix&quot;: &quot;x&quot;, &quot;ipv4Prefix&quot;: &quot;3.81.245.78&quot; } ]
}</pre></body></html>`;
