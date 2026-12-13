import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { brandContentSettings } from "../db/schema-content";

export type ContentSettings = typeof brandContentSettings.$inferSelect;

export async function contentSettings(brandId: string): Promise<ContentSettings | null> {
	const [row] = await db.select().from(brandContentSettings).where(eq(brandContentSettings.brandId, brandId)).limit(1);
	return row ?? null;
}

export async function saveContentSettings(
	brandId: string,
	values: Partial<typeof brandContentSettings.$inferInsert>,
): Promise<void> {
	await db
		.insert(brandContentSettings)
		.values({ brandId, ...values })
		.onConflictDoUpdate({ target: brandContentSettings.brandId, set: { ...values, updatedAt: new Date() } });
}
