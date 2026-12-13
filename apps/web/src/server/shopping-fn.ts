/** The AI shopping page: the products tracked answers recommend, read every 15 minutes by the worker. */

import { createServerFn } from "@tanstack/react-start";
import { deriveShopping } from "@workspace/lib/shopping/derive";
import { type ShoppingView, shoppingView } from "@workspace/lib/shopping/view";
import { z } from "zod";
import { requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";

export type { ShoppingView };

const WINDOWS = [7, 30, 90] as const;
const DEFAULT_DAYS = 30;
const REFRESH_GAP_MS = 5 * 60_000;

export const getShoppingFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			days: z
				.number()
				.int()
				.refine((days) => (WINDOWS as readonly number[]).includes(days))
				.default(DEFAULT_DAYS),
		}),
	)
	.handler(async ({ data }): Promise<ShoppingView> => {
		await requireBrandSession(data.brandId);
		return shoppingView(data.brandId, { days: data.days });
	});

/** Reads the latest answers now rather than at the next pass. */
export const refreshShoppingFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string() }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`shopping:${data.brandId}`, REFRESH_GAP_MS);
		return deriveShopping(data.brandId);
	});
