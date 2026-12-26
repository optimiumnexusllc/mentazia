import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../db/db";
import { brands, organization, prompts, rollupCompetitorMentions, rollupPromptRuns } from "../db/schema";
import { loadPortfolio, TREND_DAYS, trendDays, WINDOW_DAYS } from "../portfolio/portfolio";
import { loadPeriodStats } from "./queries";
import { summarizePeriod } from "./summary";

const now = new Date();
const bucket = new Date(now.getTime() - 60 * 60_000);
const key = { bucket, model: "chatgpt", provider: "stub", webSearchEnabled: true };
const measures = { positiveRuns: 0, neutralRuns: 0, negativeRuns: 0, mixedRuns: 0, positionSum: 0, positionedRuns: 0 };

let brandId: string;

beforeEach(async () => {
	brandId = `brand-${randomUUID()}`;
	await db.insert(organization).values({ id: brandId, name: brandId, slug: brandId, createdAt: new Date() });
	await db
		.insert(brands)
		.values({ id: brandId, organizationId: brandId, name: "Acme", website: "https://acme.example", onboarded: true });
	const [prompt] = await db
		.insert(prompts)
		.values({ brandId, value: "meilleure banque mobile" })
		.returning({ id: prompts.id });
	await db.insert(rollupPromptRuns).values({
		...key,
		...measures,
		brandId,
		promptId: prompt.id,
		runs: 100,
		brandMentionedRuns: 10,
		competitorRuns: 60,
		competitorMentions: 120,
		noMentionRuns: 30,
		fanoutRuns: 0,
		fanoutQueries: 0,
		firstRunAt: bucket,
		lastRunAt: bucket,
	});
	// Twelve competitors, so four fall outside the eight a report lists.
	await db.insert(rollupCompetitorMentions).values(
		Array.from({ length: 12 }, (_, i) => ({
			...key,
			...measures,
			brandId,
			promptId: prompt.id,
			competitorName: `Rival ${i + 1}`,
			runs: 10,
		})),
	);
});

afterEach(async () => {
	await db.delete(prompts).where(eq(prompts.brandId, brandId));
	await db.delete(brands).where(eq(brands.id, brandId));
	await db.delete(organization).where(eq(organization.id, brandId));
});

describe("share of voice", () => {
	it("is the same in a client report as in the agency portfolio", async () => {
		const portfolio = await loadPortfolio(brandId, [brandId], now);
		const from = new Date(Date.parse(trendDays(now)[TREND_DAYS - WINDOW_DAYS]));
		const stats = await loadPeriodStats(brandId, from, new Date(now.getTime() + 60_000));
		const report = summarizePeriod(stats, "Acme").shareOfVoice.find((entry) => entry.isBrand);

		expect(stats.competitors).toHaveLength(8);
		expect(stats.competitorRuns).toBe(120);
		expect(portfolio.brands[0].shareOfVoice).toBeCloseTo(10 / 130);
		expect(report?.share).toBeCloseTo(portfolio.brands[0].shareOfVoice ?? Number.NaN);
	});
});
