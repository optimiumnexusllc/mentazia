/**
 * What the app reads from each external answer, as zod schemas. The live smoke test checks real answers
 * against them and the contract tests check the documented examples, so a field that is renamed or changes
 * type upstream shows up as a failed shape rather than as silent zeros in a customer's report.
 */

import { z } from "zod";

const finite = z.number().refine(Number.isFinite, "not a finite number");

export const dfsEnvelopeShape = z.looseObject({
	status_code: z.number().int(),
	status_message: z.string(),
	tasks: z.array(
		z.looseObject({
			status_code: z.number().int(),
			status_message: z.string(),
			result: z.array(z.unknown()).nullable(),
		}),
	),
});

export const dfsUserDataShape = z.looseObject({
	login: z.string(),
	money: z.looseObject({ balance: finite, total: finite }),
});

export const dfsBacklinksSummaryShape = z.looseObject({
	target: z.string(),
	rank: finite,
	backlinks: finite,
	backlinks_spam_score: finite,
	broken_backlinks: finite,
	referring_domains: finite,
	referring_domains_nofollow: finite,
	referring_main_domains: finite,
});

export const dfsSerpShape = z.looseObject({
	items: z
		.array(
			z.looseObject({
				type: z.string(),
				rank_group: z.number().int().optional(),
				domain: z.string().nullable().optional(),
				url: z.string().nullable().optional(),
			}),
		)
		.nullable(),
});

const googleError = z.looseObject({ error: z.looseObject({ code: z.number(), message: z.string() }) });

export { googleError as googleErrorShape };

export const gscSitesShape = z.looseObject({
	siteEntry: z.array(z.looseObject({ siteUrl: z.string(), permissionLevel: z.string() })).optional(),
});

export const gscAnalyticsShape = z.looseObject({
	rows: z
		.array(
			z.looseObject({
				keys: z.array(z.string()).optional(),
				clicks: finite,
				impressions: finite,
				ctr: finite,
				position: finite,
			}),
		)
		.optional(),
});

export const gscInspectionShape = z.looseObject({
	inspectionResult: z.looseObject({
		indexStatusResult: z.looseObject({
			verdict: z.enum(["VERDICT_UNSPECIFIED", "PASS", "PARTIAL", "FAIL", "NEUTRAL"]),
			coverageState: z.string().optional(),
			robotsTxtState: z.string().optional(),
			indexingState: z.string().optional(),
			pageFetchState: z.string().optional(),
			lastCrawlTime: z.iso.datetime({ offset: true }).optional(),
			googleCanonical: z.string().optional(),
			userCanonical: z.string().optional(),
		}),
	}),
});

export const ga4AccountSummariesShape = z.looseObject({
	accountSummaries: z
		.array(
			z.looseObject({
				propertySummaries: z
					.array(z.looseObject({ property: z.string().regex(/^properties\/\d+$/), displayName: z.string() }))
					.optional(),
			}),
		)
		.optional(),
	nextPageToken: z.string().optional(),
});

export const ga4DataStreamsShape = z.looseObject({
	dataStreams: z
		.array(
			z.looseObject({
				type: z.enum([
					"DATA_STREAM_TYPE_UNSPECIFIED",
					"WEB_DATA_STREAM",
					"ANDROID_APP_DATA_STREAM",
					"IOS_APP_DATA_STREAM",
				]),
				webStreamData: z.looseObject({ defaultUri: z.string().optional() }).optional(),
			}),
		)
		.optional(),
	nextPageToken: z.string().optional(),
});

export const ga4ReportShape = z.looseObject({
	rows: z
		.array(
			z.looseObject({
				dimensionValues: z.array(z.looseObject({ value: z.string() })),
				metricValues: z.array(z.looseObject({ value: z.string().regex(/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i) })),
			}),
		)
		.optional(),
});

/** WCF's JSON wrapper: every Bing Webmaster answer sits under `d`. */
export const bingEnvelopeShape = <T extends z.ZodType>(inner: T) => z.looseObject({ d: inner });
const bingDate = z.string().regex(/^\/Date\(-?\d+([+-]\d{4})?\)\/$/);

export const bingSitesShape = bingEnvelopeShape(z.array(z.looseObject({ Url: z.string(), IsVerified: z.boolean() })));

export const bingQueryStatsShape = bingEnvelopeShape(
	z.array(
		z.looseObject({
			Query: z.string(),
			Clicks: finite,
			Impressions: finite,
			AvgImpressionPosition: finite,
			Date: bingDate,
		}),
	),
);

export const bingCrawlStatsShape = bingEnvelopeShape(
	z.array(
		z.looseObject({
			Date: bingDate,
			InIndex: finite,
			CrawledPages: finite,
			CrawlErrors: finite,
			BlockedByRobotsTxt: finite,
			Code4xx: finite,
			Code5xx: finite,
			InLinks: finite,
		}),
	),
);

export const bingLinkCountsShape = bingEnvelopeShape(
	z.looseObject({ Links: z.array(z.looseObject({ Url: z.string(), Count: finite })), TotalPages: finite }),
);

export const bingUrlInfoShape = bingEnvelopeShape(
	z.looseObject({ HttpStatus: finite, LastCrawledDate: bingDate, DiscoveryDate: bingDate }),
);

export const cloroCreditsShape = z.looseObject({
	remaining: finite,
	perCycle: finite,
	cycleResetsAt: z.iso.datetime({ offset: true }),
});

export const cloroCountriesShape = z.array(z.string().regex(/^[A-Z]{2}$/));

export const cloroTaskShape = z.looseObject({
	task: z.looseObject({ id: z.string(), status: z.enum(["QUEUED", "PROCESSING", "COMPLETED", "FAILED"]) }),
	response: z.looseObject({}).optional(),
});

export const resendDomainsShape = z.looseObject({
	object: z.literal("list"),
	data: z.array(
		z.looseObject({
			name: z.string(),
			status: z.enum([
				"not_started",
				"pending",
				"verified",
				"failed",
				"temporary_failure",
				"partially_verified",
				"partially_failed",
			]),
			capabilities: z.looseObject({ sending: z.enum(["enabled", "disabled"]) }).optional(),
		}),
	),
});

export const stripePriceListShape = z.looseObject({
	object: z.literal("list"),
	data: z.array(
		z.looseObject({
			id: z.string().startsWith("price_"),
			active: z.boolean(),
			lookup_key: z.string().nullable(),
			currency: z.string(),
			unit_amount: z.number().int().nullable(),
			recurring: z.looseObject({ interval: z.enum(["day", "week", "month", "year"]) }).nullable(),
		}),
	),
});

export const signatureDirectoryShape = z.looseObject({
	keys: z.array(z.looseObject({ kty: z.string(), crv: z.string().optional(), x: z.string().optional() })).min(1),
});

export const ipRangeListShape = z.looseObject({
	prefixes: z
		.array(z.union([z.looseObject({ ipv4Prefix: z.string() }), z.looseObject({ ipv6Prefix: z.string() })]))
		.min(1),
});

/** The first problem a schema finds, as a short path and message. */
export function shapeProblem(schema: z.ZodType, value: unknown): string | null {
	const result = schema.safeParse(value);
	if (result.success) return null;
	const issue = result.error.issues[0];
	if (!issue) return "invalid";
	const path = issue.path.length > 0 ? issue.path.join(".") : "(racine)";
	return `${path} : ${issue.message}`;
}
