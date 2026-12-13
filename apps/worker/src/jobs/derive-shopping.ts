import { type DeriveShoppingResult, deriveShoppingForAllBrands } from "@workspace/lib/shopping/derive";
import type { Job } from "pg-boss";

export const DERIVE_SHOPPING_QUEUE = "derive-shopping";
/** Every 15 minutes: new answers are read for products soon after they are judged. */
export const DERIVE_SHOPPING_CRON = "*/15 * * * *";

export interface DeriveShoppingData {
	source?: "scheduled" | "manual";
}

export async function deriveShoppingJob(_jobs: Job<DeriveShoppingData>[]): Promise<DeriveShoppingResult> {
	const result = await deriveShoppingForAllBrands();
	if (result.runs > 0) {
		console.log(`[shopping] read ${result.runs} answers, ${result.withProducts} recommended products`);
	}
	return result;
}
