/**
 * Estimated demand on the prompt list: one query for the brand, read by each
 * prompt card through context so the virtualized list's props stay untouched.
 */

import { useQuery } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { formatNumber } from "@/components/search-engines/labels";
import { getPromptDemandFn } from "@/server/content-fn";

export interface PromptDemand {
	volume: number | null;
	source: "ai" | "google" | null;
}

const PromptDemandContext = createContext<Map<string, PromptDemand> | null>(null);

/** Hourly at most: volumes change once a month. */
const STALE_MS = 3_600_000;

function demandOf(aiVolume: number | null, googleVolume: number | null): PromptDemand {
	if (aiVolume !== null) return { volume: aiVolume, source: "ai" };
	return { volume: googleVolume, source: googleVolume === null ? null : "google" };
}

export function usePromptDemand(brandId: string | undefined): Map<string, PromptDemand> {
	const { data } = useQuery({
		queryKey: ["prompt-demand", brandId],
		queryFn: () => getPromptDemandFn({ data: { brandId: brandId ?? "" } }),
		enabled: Boolean(brandId),
		staleTime: STALE_MS,
	});
	return useMemo(
		() => new Map((data ?? []).map((row) => [row.promptId, demandOf(row.aiVolume, row.googleVolume)])),
		[data],
	);
}

export function PromptDemandProvider({ value, children }: { value: Map<string, PromptDemand>; children: ReactNode }) {
	return <PromptDemandContext.Provider value={value}>{children}</PromptDemandContext.Provider>;
}

export function PromptDemandBadge({ promptId }: { promptId: string }) {
	const demand = useContext(PromptDemandContext)?.get(promptId);
	if (!demand || demand.volume === null) return null;
	const source =
		demand.source === "ai" ? tl("questions aux IA", "AI questions") : tl("recherches Google", "Google searches");
	return (
		<span
			className="whitespace-nowrap rounded-md border px-2 py-0.5 text-xs text-muted-foreground"
			title={tl(
				`Estimation DataForSEO : ${formatNumber(demand.volume)} ${source} par mois`,
				`DataForSEO estimate: ${formatNumber(demand.volume)} ${source} a month`,
			)}
		>
			≈ {formatNumber(demand.volume)} / {tl("mois", "mo")}
			<span className="sr-only">
				{" "}
				({source}, {tl("estimation", "estimate")})
			</span>
		</span>
	);
}
