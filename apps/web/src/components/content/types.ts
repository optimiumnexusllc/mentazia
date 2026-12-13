import type { getContentOverviewFn } from "@/server/content-fn";

export type ContentOverview = Awaited<ReturnType<typeof getContentOverviewFn>>;
