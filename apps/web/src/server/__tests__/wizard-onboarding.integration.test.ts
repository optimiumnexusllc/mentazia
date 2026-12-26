import { randomUUID } from "node:crypto";
import { MAX_PROMPTS } from "@workspace/lib/constants";
import { db } from "@workspace/lib/db/db";
import { brands, competitors, prompts } from "@workspace/lib/db/schema";
import { organizationFreePlans } from "@workspace/lib/db/schema-agency";
import { WriteDeniedError } from "@workspace/lib/entitlements";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createBrand, deleteBrand } from "@/test/integration/stats-fixtures";
import { saveWizardOnboarding } from "../onboarding-core";
import { createPrompts } from "../prompts-core";

vi.mock("@/lib/job-scheduler", () => ({ createMultiplePromptJobSchedulers: async () => undefined }));

const FREE_PLAN_PROMPTS = 10;
const OVER_FREE_PLAN = FREE_PLAN_PROMPTS + 5;

let brandId: string;

beforeAll(async () => {
	vi.stubEnv("DEPLOYMENT_MODE", "cloud");
	brandId = await createBrand({ name: "Nom d’origine", website: "https://origine.example" });
	await db.update(brands).set({ onboarded: false }).where(eq(brands.id, brandId));
	await db.insert(organizationFreePlans).values({ organizationId: brandId, activatedByUserId: `user-${randomUUID()}` });
});

afterAll(async () => {
	vi.unstubAllEnvs();
	await deleteBrand(brandId);
});

function wizardInput(promptCount: number) {
	return {
		brandId,
		brandName: "Nouveau nom",
		website: "https://origine.example",
		additionalDomains: ["autre.example"],
		aliases: ["Alias"],
		competitors: [{ name: "Rival", domains: ["rival.example"], aliases: [] }],
		prompts: Array.from({ length: promptCount }, (_, index) => ({
			value: `meilleur service numéro ${index}`,
			tags: [],
			enabled: true,
		})),
	};
}

describe("saving the first-brand wizard", () => {
	it("writes nothing when the prompts exceed the plan", async () => {
		const refusal = await saveWizardOnboarding(wizardInput(OVER_FREE_PLAN)).catch((error: unknown) => error);

		expect(refusal).toBeInstanceOf(WriteDeniedError);
		expect((refusal as WriteDeniedError).code).toBe("prompt-limit");
		const row = await db.query.brands.findFirst({ where: eq(brands.id, brandId) });
		expect(row).toMatchObject({ name: "Nom d’origine", onboarded: false, aliases: [] });
		expect(await db.select().from(competitors).where(eq(competitors.brandId, brandId))).toHaveLength(0);
		expect(await db.select().from(prompts).where(eq(prompts.brandId, brandId))).toHaveLength(0);
	});

	it("saves everything together when the plan allows it", async () => {
		const saved = await saveWizardOnboarding(wizardInput(FREE_PLAN_PROMPTS));

		expect(saved).toMatchObject({ name: "Nouveau nom", onboarded: true });
		expect(await db.select().from(competitors).where(eq(competitors.brandId, brandId))).toHaveLength(1);
		expect(await db.select().from(prompts).where(eq(prompts.brandId, brandId))).toHaveLength(FREE_PLAN_PROMPTS);
	});
});

describe("the per-brand prompt cap", () => {
	it("holds for the API, MCP and the wizard too, paused prompts included", async () => {
		const capped = await createBrand({ name: "Plein" });
		vi.stubEnv("DEPLOYMENT_MODE", "local");
		try {
			await db
				.insert(prompts)
				.values(Array.from({ length: MAX_PROMPTS - 5 }, (_, i) => ({ brandId: capped, value: `question ${i}` })));
			const paused = Array.from({ length: 10 }, (_, i) => ({
				value: `nouvelle question ${i}`,
				tags: [] as string[],
				enabled: false,
			}));
			const viaApi = await createPrompts(
				{ id: capped, name: "Plein", website: "https://acme.example", organizationId: capped },
				{ prompts: paused },
			).catch((error: unknown) => error);
			const viaWizard = await saveWizardOnboarding({ ...wizardInput(0), brandId: capped, prompts: paused }).catch(
				(error: unknown) => error,
			);
			for (const refusal of [viaApi, viaWizard]) {
				expect(refusal).toBeInstanceOf(WriteDeniedError);
				expect((refusal as WriteDeniedError).code).toBe("prompt-cap");
			}
			expect(await db.select().from(prompts).where(eq(prompts.brandId, capped))).toHaveLength(MAX_PROMPTS - 5);
		} finally {
			vi.stubEnv("DEPLOYMENT_MODE", "cloud");
			await deleteBrand(capped);
		}
	});
});
