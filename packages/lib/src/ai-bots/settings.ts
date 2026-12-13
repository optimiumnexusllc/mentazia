/** A brand's collection setup: its key (stored hashed), its public site id and its GA4 property. */

import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { aiCollectSettings, aiGa4Daily } from "../db/schema-ai-bots";
import { collectKeyHint, generateCollectKey, generateSiteId, hashCollectKey } from "./keys";

export type CollectSettings = typeof aiCollectSettings.$inferSelect;

export async function collectSettings(brandId: string): Promise<CollectSettings> {
	await db.insert(aiCollectSettings).values({ brandId, siteId: generateSiteId() }).onConflictDoNothing();
	const [row] = await db.select().from(aiCollectSettings).where(eq(aiCollectSettings.brandId, brandId)).limit(1);
	if (!row) throw new Error("brand");
	return row;
}

/**
 * A new key replaces the old one at once, and the public site id changes with
 * it, so a leaked script tag stops working too. The key is returned this once.
 */
export async function rotateCollectKey(brandId: string, now = new Date()): Promise<{ key: string; hint: string }> {
	await collectSettings(brandId);
	const key = generateCollectKey();
	await db
		.update(aiCollectSettings)
		.set({ keyHash: hashCollectKey(key), keyHint: collectKeyHint(key), keyCreatedAt: now, siteId: generateSiteId() })
		.where(eq(aiCollectSettings.brandId, brandId));
	return { key, hint: collectKeyHint(key) };
}

export async function revokeCollectKey(brandId: string): Promise<void> {
	await db
		.update(aiCollectSettings)
		.set({ keyHash: null, keyHint: null, keyCreatedAt: null, siteId: generateSiteId() })
		.where(eq(aiCollectSettings.brandId, brandId));
}

export async function setGa4Property(brandId: string, property: string | null): Promise<void> {
	await collectSettings(brandId);
	await db
		.update(aiCollectSettings)
		.set({ ga4Property: property, ga4Status: null, ga4Error: null, ga4CheckedAt: null })
		.where(eq(aiCollectSettings.brandId, brandId));
	await db.delete(aiGa4Daily).where(eq(aiGa4Daily.brandId, brandId));
}
