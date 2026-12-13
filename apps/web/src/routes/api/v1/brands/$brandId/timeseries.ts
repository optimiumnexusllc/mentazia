/**
 * GET /api/v1/brands/:brandId/timeseries — the brand's figures day by day, per
 * model or summed, for BI tools such as Looker Studio. The same scope as the
 * dashboard summary (enabled, unbranded prompts).
 */
import { createFileRoute } from "@tanstack/react-router";
import { loadDailySeries } from "@workspace/lib/agency";
import { z } from "zod";
import { publicRange, resolveAnalyticsWindow } from "@/lib/api/analytics-range";
import { ApiError, createApiHandler, withMethodGuard } from "@/lib/api/handler";
import { analyticsListPaging, instant, offsetOf, paginationOf } from "@/lib/api/query";
import { brandTimeseriesSchema } from "@/lib/api/schemas/timeseries";
import { requireBrandInScope } from "@/lib/api/scope";

/** Two years a request: a dashboard's longest range, and still one quick read of the rollups. */
const MAX_WINDOW_DAYS = 731;
const DAY_MS = 86_400_000;

const timeseriesQuery = z.object({
	start: instant,
	end: instant,
	model: z.string().optional(),
	split: z.enum(["model", "none"]).default("model"),
	...analyticsListPaging,
});

export const Route = createFileRoute("/api/v1/brands/$brandId/timeseries")({
	server: {
		handlers: withMethodGuard({
			GET: createApiHandler({
				response: brandTimeseriesSchema,
				query: timeseriesQuery,
				scopes: ["read"],
				handle: async ({ params, query, auth }) => {
					const brand = await requireBrandInScope(auth, params.brandId);
					const range = resolveAnalyticsWindow(query.start, query.end);
					const from = new Date(range.from);
					const to = new Date(range.to);
					if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * DAY_MS) {
						throw new ApiError(400, "Validation Error", `The window can span ${MAX_WINDOW_DAYS} days at most`);
					}
					const points = await loadDailySeries(brand.id, from, to, {
						byModel: query.split === "model",
						model: query.model,
					});
					const offset = offsetOf(query);
					return {
						brandId: brand.id,
						range: publicRange(range),
						data: points.slice(offset, offset + query.limit).map((point) => ({
							date: point.date,
							model: point.model,
							answers: point.runs,
							mentions: point.mentions,
							visibility: point.visibility,
							shareOfVoice: point.shareOfVoice,
							sentiment: point.sentiment,
							citations: point.citations,
						})),
						pagination: paginationOf(query, points.length),
					};
				},
			}),
		}),
	},
});
