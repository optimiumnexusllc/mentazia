/**
 * Exports server functions only: any other export would drag server-only code
 * into the client bundle. Plain functions belong in ./ai-market-core.ts.
 */
import { createServerFn } from "@tanstack/react-start";
import { getLocale } from "@workspace/i18n";
import { z } from "zod";
import { requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { type AiMarketView, aiMarketView, saveAiMarket } from "@/server/ai-market-core";
import { aiMarketSchema } from "@/server/onboarding-core";

export type { AiMarketView };

export const getAiMarketFn = createServerFn({ method: "GET" })
	.validator(z.object({ brandId: z.string().min(1) }))
	.handler(async ({ data }): Promise<AiMarketView> => {
		await requireBrandSession(data.brandId);
		const view = await aiMarketView(data.brandId, getLocale() === "en" ? "en" : "fr");
		if (!view) throw new Error("Brand not found");
		return view;
	});

export const setAiMarketFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string().min(1), market: aiMarketSchema.nullable() }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		await saveAiMarket(data.brandId, data.market);
		return { ok: true };
	});
