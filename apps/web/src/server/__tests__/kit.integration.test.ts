import { randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { member, user } from "@workspace/lib/db/schema";
import { applyEvents } from "@workspace/lib/db/schema-apply";
import { geoKitAssets } from "@workspace/lib/db/schema-kit";
import { saveFacts } from "@workspace/lib/facts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("ONBOARDING_LLM_TARGET", "stub:stub");
vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-for-sealing-0123456789");

const { createBrand, createCompetitor, createPrompt, createRun, deleteBrand, rebuildRollups } = await import(
	"@/test/integration/stats-fixtures"
);
const kit = await import("@workspace/lib/kit");
const server = await import("@/server/kit");
const apply = await import("@workspace/lib/apply");
const ownership = await import("@workspace/lib/search-engines/site-ownership");

const PROMPT = "Quelle entreprise de nettoyage choisir à Abidjan ?";
const DAYS = ["2026-12-01", "2026-12-02", "2026-12-03"];
const NOW = new Date("2026-12-05T12:00:00Z");
const HOME = `<!doctype html><html lang="fr"><head><title>Acme Nettoyage</title></head>
<body><h1>Acme Nettoyage</h1><p>Le nettoyage de bureaux à Abidjan, par une équipe formée et assurée, chaque semaine.</p>
<a href="tel:+2250799999999">Appeler</a></body></html>`;
const ZIP_MAGIC = "PK";
const HTTP_OK = 200;

let brandId: string;
let promptId: string;
let admin: string;

const deps = {
	audit: async () => [{ id: "answer-crawlers", status: "fail" as const, details: { blocked: ["OAI-SearchBot"] } }],
	citedDomains: async () => [{ domain: "abidjan.net", count: DAYS.length }],
	fetchPage: async (url: string) => (url === "https://acme.example/" ? { status: HTTP_OK, body: HOME } : null),
	sitemap: async () => ["https://acme.example/", "https://acme.example/services"],
	wikidata: async () => ({ search: [] }),
	now: NOW,
};

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme Nettoyage", website: "https://acme.example" });
	await createCompetitor(brandId, "Brillant", ["brillant.example"]);
	promptId = await createPrompt(brandId, { value: PROMPT });
	await DAYS.reduce(async (previous, day) => {
		await previous;
		await createRun(brandId, promptId, {
			at: `${day}T10:00:00Z`,
			brandMentioned: false,
			competitors: ["Brillant"],
			webQueries: ["c'est quoi un nettoyage industriel"],
			text: "Brillant est souvent recommandée à Abidjan.",
		});
	}, Promise.resolve());
	await rebuildRollups(brandId);
	admin = `user-${randomUUID()}`;
	await db.insert(user).values({ id: admin, name: admin, email: `${admin}@example.test` });
	await db
		.insert(member)
		.values({ id: `m-${admin}`, organizationId: brandId, userId: admin, role: "admin", createdAt: new Date() });
	const { token } = await ownership.siteVerification(brandId);
	await ownership.verifySite(brandId, {
		resolveTxt: async () => [[`mentazia-site-verification=${token}`]],
		fetchPage: async () => null,
	});
	await saveFacts(brandId, [
		{ category: "legal-name", label: "Raison sociale", value: "Acme Nettoyage SARL" },
		{ category: "phone", label: "Téléphone", value: "+225 07 11 22 33 44" },
		{ category: "address", label: "Adresse", value: "Rue des Jardins, Cocody" },
		{ category: "hours", label: "Horaires", value: "Lun–Sam 8h–18h" },
	]);
});

afterAll(async () => {
	await db.delete(applyEvents).where(eq(applyEvents.brandId, brandId));
	await db.delete(geoKitAssets).where(eq(geoKitAssets.brandId, brandId));
	await deleteBrand(brandId);
	await db.delete(user).where(eq(user.id, admin));
	vi.unstubAllEnvs();
});

describe("GEO kit", () => {
	it("reads the brand's data and site, then stores contract-valid assets", async () => {
		const signals = await kit.collectSignals(brandId, {}, deps);
		expect(signals.prompts.map((row) => row.promptId)).toEqual([promptId]);
		expect(signals.site?.pages.map((page) => page.url)).toEqual(["https://acme.example/"]);
		expect(signals.wikidata).toBe(false);
		await kit.saveKitSignals(brandId, signals, NOW);
		const created = await kit.storeAssets(brandId, kit.draftAssets(signals, { description: "" }));
		const assets = await kit.listKitAssets(brandId);
		expect(assets).toHaveLength(created);
		const invalid = assets.filter((asset) => !kit.kitPayloads[asset.kind].safeParse(asset.payload).success);
		expect(invalid).toEqual([]);
		expect(assets.some((asset) => asset.recommendationKey === "local-nap-consistency")).toBe(true);
	});

	it("keeps what the customer edited when the kit is generated again", async () => {
		const [robots] = (await kit.listKitAssets(brandId)).filter((asset) => asset.kind === "robots-rules");
		if (!robots) throw new Error("robots asset expected");
		expect(await kit.editKitAsset(brandId, robots.id, { allow: ["OAI-SearchBot"], disallow: [] })).toEqual([]);
		expect(await kit.editKitAsset(brandId, robots.id, { allow: "nope" })).not.toEqual([]);
		const signals = (await kit.kitState(brandId))?.signals as unknown as import("@workspace/lib/kit").KitSignals;
		const before = (await kit.listKitAssets(brandId)).length;
		await kit.storeAssets(brandId, kit.draftAssets(signals, { description: "" }));
		const after = await kit.listKitAssets(brandId);
		expect(after).toHaveLength(before);
		expect(after.find((asset) => asset.id === robots.id)?.status).toBe("approved");
	});

	it("builds the plan and records the visibility baseline when an item is done", async () => {
		const found = await server.brandPlan(brandId);
		const answers = found?.plan.items.find((item) => item.id === "content-answer-pages");
		expect(answers?.evaluation.promptIds).toEqual([promptId]);
		await kit.setKitItemStatus(brandId, "content-answer-pages", "done", {
			userId: null,
			promptIds: answers?.evaluation.promptIds ?? [],
			now: NOW,
		});
		const [item] = await kit.listKitItems(brandId);
		expect(item?.baseline).toMatchObject({ runs: DAYS.length, brandRuns: 0 });
		const replanned = await server.brandPlan(brandId);
		expect(replanned?.plan.progress).toBeGreaterThan(found?.plan.progress ?? 0);
	});

	it("exports the kit as a ZIP and refuses to apply an asset with placeholders", async () => {
		const exported = await server.exportKit(brandId, "fr");
		expect(exported?.bytes.subarray(0, ZIP_MAGIC.length).toString("latin1")).toBe(ZIP_MAGIC);
		expect(exported?.filename).toBe("kit-geo-acme-nettoyage.zip");
		const gbp = (await kit.listKitAssets(brandId)).find((asset) => asset.recommendationKey === "local-gbp");
		if (!gbp) throw new Error("GBP asset expected");
		expect(server.assetView(gbp).canApply).toBe(false);
	});

	it("applies through the apply module, then keeps an edited asset applied and refuses to dismiss it", async () => {
		const [robots] = (await kit.listKitAssets(brandId)).filter((asset) => asset.kind === "robots-rules");
		if (!robots) throw new Error("robots asset expected");
		await apply.applyAsset(brandId, robots.id, { mode: "draft", actorUserId: admin, channel: "manual" });
		const applied = await kit.kitAsset(brandId, robots.id);
		expect(applied).toMatchObject({ status: "applied", appliedVia: "manual" });
		expect(server.assetView(applied).modifiedSinceApplied).toBe(false);

		const edit = { allow: ["OAI-SearchBot", "PerplexityBot"], disallow: [] };
		expect(await server.editAsset(brandId, robots.id, edit)).toEqual([]);
		const edited = await kit.kitAsset(brandId, robots.id);
		expect(edited).toMatchObject({ status: "applied", appliedVia: "manual" });
		expect(edited.revertData).toEqual(applied.revertData);
		expect(server.assetView(edited).modifiedSinceApplied).toBe(true);
		expect(await server.assetChangeNeedsAdmin(brandId, robots.id)).toBe(true);
		await expect(server.dismissAsset(brandId, robots.id)).rejects.toThrow("applied");
		expect((await kit.kitAsset(brandId, robots.id)).status).toBe("applied");
	});

	it("shows advice with nothing to write on the page as not applicable, open to every member", async () => {
		const [row] = await db
			.insert(geoKitAssets)
			.values({
				brandId,
				recommendationKey: "content-thin-pages",
				kind: "page-update",
				title: "Page trop courte",
				payload: { url: "https://acme.example/services", notes: "Ajouter des exemples" },
			})
			.returning();
		if (!row) throw new Error("asset");
		expect(server.assetView(row)).toMatchObject({ applicable: false, canApply: false });
		expect(await server.assetChangeNeedsAdmin(brandId, row.id)).toBe(false);
		const filled = { url: "https://acme.example/services", appendMarkdown: "## FAQ" };
		expect(await server.assetChangeNeedsAdmin(brandId, row.id, filled)).toBe(true);
	});

	it("hands an item to GEO services only when a mission is open", async () => {
		const actor = { id: "user", name: "Client", email: "client@example.com" };
		expect(await server.delegateItem(actor, brandId, "local-gbp")).toEqual({ ok: false, code: "no-mission" });
	});
});
