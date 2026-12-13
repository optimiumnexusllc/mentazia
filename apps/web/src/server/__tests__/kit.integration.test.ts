import { saveFacts } from "@workspace/lib/facts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("ONBOARDING_LLM_TARGET", "stub:stub");

const { createBrand, createCompetitor, createPrompt, createRun, deleteBrand, rebuildRollups } = await import(
	"@/test/integration/stats-fixtures"
);
const kit = await import("@workspace/lib/kit");
const server = await import("@/server/kit");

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
	await saveFacts(brandId, [
		{ category: "legal-name", label: "Raison sociale", value: "Acme Nettoyage SARL" },
		{ category: "phone", label: "Téléphone", value: "+225 07 11 22 33 44" },
		{ category: "address", label: "Adresse", value: "Rue des Jardins, Cocody" },
		{ category: "hours", label: "Horaires", value: "Lun–Sam 8h–18h" },
	]);
});

afterAll(async () => {
	await deleteBrand(brandId);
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
		expect(await server.applyAsset(brandId, gbp.id)).toEqual({ ok: false, code: "not-ready" });
	});

	it("applies through the registered channel only, and records the outcome", async () => {
		const [robots] = (await kit.listKitAssets(brandId)).filter((asset) => asset.kind === "robots-rules");
		if (!robots) throw new Error("robots asset expected");
		expect(await server.applyAsset(brandId, robots.id)).toEqual({ ok: false, code: "no-channel" });
		const applied: string[] = [];
		kit.registerApplyChannel({
			apply: async (_brand, assetId) => {
				applied.push(assetId);
				return { ok: true, via: "hosted" };
			},
		});
		try {
			expect((await server.applyAsset(brandId, robots.id)).ok).toBe(true);
		} finally {
			kit.registerApplyChannel(null);
		}
		expect(applied).toEqual([robots.id]);
		const stored = await kit.kitAsset(brandId, robots.id);
		expect(stored).toMatchObject({ status: "applied", appliedVia: "hosted" });
	});

	it("hands an item to GEO services only when a mission is open", async () => {
		const actor = { id: "user", name: "Client", email: "client@example.com" };
		expect(await server.delegateItem(actor, brandId, "local-gbp")).toEqual({ ok: false, code: "no-mission" });
	});
});
