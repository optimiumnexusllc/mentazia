import { randomUUID } from "node:crypto";
import { MAX_PROMPT_CHARS } from "@workspace/lib/constants";
import { db } from "@workspace/lib/db/db";
import { brands, organization, promptRuns, prompts, usageEvents } from "@workspace/lib/db/schema";
import { organizationFreePlans } from "@workspace/lib/db/schema-agency";
import { eq } from "drizzle-orm";
import type { Job } from "pg-boss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isOrgOverDailyCeiling, type ProcessPromptData, processPromptJob } from "./process-prompt";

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

describe("process-prompt length guard", () => {
	it("sends nothing for a prompt longer than a prompt may be", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(await runPrompt(await addPrompt("x".repeat(MAX_PROMPT_CHARS + 1)))).toEqual([]);
		expect(await db.select().from(usageEvents).where(eq(usageEvents.brandId, brandId))).toEqual([]);
	});
});

describe("process-prompt with an empty answer", () => {
	it("counts a reply with no answer as a failed run, not as one that names nobody", async () => {
		vi.stubEnv("SCRAPE_TARGETS", "chatgpt:openrouter:moonshotai/kimi-k2.5:online");
		vi.stubEnv("OPENROUTER_API_KEY", "test-key");
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValue(
					new Response(JSON.stringify({ choices: [{ message: { content: "" }, finish_reason: "length" }] })),
				),
		);
		try {
			expect(await runPrompt(await addPrompt("meilleure banque"))).toEqual([]);
		} finally {
			vi.unstubAllGlobals();
		}
		const events = await db
			.select({ type: usageEvents.eventType })
			.from(usageEvents)
			.where(eq(usageEvents.brandId, brandId));
		expect(events.length).toBeGreaterThan(0);
		expect(events.every((event) => event.type === "prompt_run_failed")).toBe(true);
	});
});

describe("process-prompt for a prompt that no longer runs", () => {
	it("treats a disabled overlong prompt like any disabled prompt, without reporting it", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const promptId = await addPrompt("x".repeat(MAX_PROMPT_CHARS + 100));
		await db.update(prompts).set({ enabled: false }).where(eq(prompts.id, promptId));

		await runPrompt(promptId);

		const logged = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
		expect(logged).toContain(`Prompt ${promptId}: disabled, rescheduling in 24h`);
		expect(warn.mock.calls.map((call) => String(call[0])).join("\n")).not.toContain("not sending it");
	});
});

describe("process-prompt after a downgrade to fewer brands", () => {
	it("keeps running the oldest brand and stops the one past the plan's brand count", async () => {
		const newer = `${brandId}-newer`;
		await db.insert(organizationFreePlans).values({ organizationId: brandId, activatedByUserId: "someone" });
		await db.insert(brands).values({
			id: newer,
			organizationId: brandId,
			name: "Acme Two",
			website: "https://two.acme.sn",
			onboarded: true,
			createdAt: new Date(Date.now() + 60_000),
		});
		vi.stubEnv("DEPLOYMENT_MODE", "cloud");
		vi.stubEnv("SCRAPE_TARGETS", "chatgpt:stub");
		try {
			const kept = await addPrompt("meilleure banque");
			const [{ id: stopped }] = await db
				.insert(prompts)
				.values({ brandId: newer, value: "meilleure assurance" })
				.returning({ id: prompts.id });
			expect((await runPrompt(kept)).length).toBeGreaterThan(0);
			expect(await runPrompt(stopped)).toEqual([]);
		} finally {
			await db.delete(promptRuns).where(eq(promptRuns.brandId, newer));
			await db.delete(prompts).where(eq(prompts.brandId, newer));
			await db.delete(brands).where(eq(brands.id, newer));
		}
	});
});

describe("process-prompt daily ceiling", () => {
	it("leaves out Lab conversations, which the Lab allowance already caps", async () => {
		const event = (eventType: string, units: number) => ({ organizationId: brandId, brandId, eventType, units });
		await db
			.insert(usageEvents)
			.values([
				...Array.from({ length: 60 }, () => event("prompt_run", 1)),
				...Array.from({ length: 3 }, () => event("conversation_run", 16)),
			]);
		expect(await isOrgOverDailyCeiling(brandId, 75)).toBe(false);
		expect(await isOrgOverDailyCeiling(brandId, 60)).toBe(true);
	});
});
