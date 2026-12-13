import { randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brands, organization, promptRuns, prompts, usageEvents } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import type { Job } from "pg-boss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ProcessPromptData, processPromptJob } from "./process-prompt";

let brandId: string;

async function addPrompt(value: string): Promise<string> {
	const [row] = await db.insert(prompts).values({ brandId, value }).returning({ id: prompts.id });
	return row.id;
}

async function runPrompt(promptId: string) {
	await processPromptJob([{ data: { promptId } } as Job<ProcessPromptData>]);
	const rows = await db
		.select({ country: promptRuns.aiCountry, language: promptRuns.aiLanguage, how: promptRuns.aiLocalization })
		.from(promptRuns)
		.where(eq(promptRuns.promptId, promptId));
	// A deployment may sample each target several times; every sample carries the market.
	return [...new Map(rows.map((row) => [JSON.stringify(row), row])).values()];
}

beforeEach(async () => {
	vi.stubEnv("SCRAPE_TARGETS", "chatgpt:stub:online");
	vi.stubEnv("DEPLOYMENT_MODE", "local");
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	brandId = `brand-${randomUUID()}`;
	await db.insert(organization).values({ id: brandId, name: brandId, slug: brandId, createdAt: new Date() });
	await db.insert(brands).values({
		id: brandId,
		organizationId: brandId,
		name: "Acme",
		website: "https://acme.sn",
		onboarded: true,
	});
});

afterEach(async () => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	await db.delete(usageEvents).where(eq(usageEvents.brandId, brandId));
	await db.delete(promptRuns).where(eq(promptRuns.brandId, brandId));
	await db.delete(prompts).where(eq(prompts.brandId, brandId));
	await db.delete(brands).where(eq(brands.id, brandId));
	await db.delete(organization).where(eq(organization.id, brandId));
});

describe("process-prompt market", () => {
	it("reads each answer from the brand's market, picking up a change at the next cycle", async () => {
		expect(await runPrompt(await addPrompt("meilleure banque"))).toEqual([
			{ country: "SN", language: "fr", how: "native" },
		]);

		await db.update(brands).set({ aiCountry: "CM", aiLanguage: "en" }).where(eq(brands.id, brandId));

		expect(await runPrompt(await addPrompt("best bank"))).toEqual([{ country: "CM", language: "en", how: "native" }]);
	});
});
