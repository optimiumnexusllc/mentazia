import { FACT_PROPOSAL_RUNS_PER_DAY } from "@workspace/lib/constants";
import { db } from "@workspace/lib/db/db";
import { publicToolCounters } from "@workspace/lib/db/schema-public-tools";
import type { getOrgEntitlements } from "@workspace/lib/entitlements";
import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { takeFactProposalRun } from "@/server/fact-proposals";
import { createBrand, deleteBrand } from "@/test/integration/stats-fixtures";

type Entitlements = Awaited<ReturnType<typeof getOrgEntitlements>>;

const NOW = new Date("2026-12-26T09:00:00Z");
const brandIds: string[] = [];

const plan = (trackingActive: boolean) => async () => ({ unlimited: false, trackingActive }) as unknown as Entitlements;

async function brand(): Promise<string> {
	const id = await createBrand();
	brandIds.push(id);
	return id;
}

afterAll(async () => {
	await db.delete(publicToolCounters).where(
		inArray(
			publicToolCounters.key,
			brandIds.map((id) => `facts-prefill:${id}`),
		),
	);
	await Promise.all(brandIds.map(deleteBrand));
});

describe("proposing a brand's facts", () => {
	it("needs an active plan, and spends nothing without one", async () => {
		const id = await brand();
		await expect(takeFactProposalRun(id, { entitlements: plan(false), now: NOW })).rejects.toThrow("offre active");
		const counted = await db
			.select()
			.from(publicToolCounters)
			.where(inArray(publicToolCounters.key, [`facts-prefill:${id}`]));
		expect(counted).toEqual([]);
	});

	it("allows a few runs a day per brand, then says when to come back", async () => {
		const [id, other] = [await brand(), await brand()];
		const deps = { entitlements: plan(true), now: NOW };
		await Promise.all(
			Array.from({ length: FACT_PROPOSAL_RUNS_PER_DAY }, () =>
				expect(takeFactProposalRun(id, deps)).resolves.toBeUndefined(),
			),
		);
		await expect(takeFactProposalRun(id, deps)).rejects.toThrow("Réessayez dans 15 heures");
		await expect(takeFactProposalRun(other, deps)).resolves.toBeUndefined();
	});
});
