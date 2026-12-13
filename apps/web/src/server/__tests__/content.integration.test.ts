import { db } from "@workspace/lib/db/db";
import { prompts } from "@workspace/lib/db/schema";
import { contentGenerations, keywordVolumes } from "@workspace/lib/db/schema-content";
import { storeSnapshot } from "@workspace/lib/search-engines/sync";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("ONBOARDING_LLM_TARGET", "stub:stub");
vi.stubEnv("DATAFORSEO_LOGIN", "l");
vi.stubEnv("DATAFORSEO_PASSWORD", "p");
vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-long-enough");

const { createBrand, createCompetitor, createPrompt, createRun, deleteBrand, rebuildRollups } = await import(
	"@/test/integration/stats-fixtures"
);
const content = await import("@workspace/lib/content");

const PROMPT = "Quelle est la meilleure banque en ligne au Sénégal ?";
let brandId: string;
let promptId: string;
const dfsCalls: string[] = [];

/** DataForSEO answering both volume endpoints for whatever keywords it is sent. */
const dataForSeo = (async (url: string, init: RequestInit) => {
	const path = new URL(url).pathname;
	dfsCalls.push(path);
	const [task] = JSON.parse(String(init.body)) as [{ keywords: string[] }];
	const result = path.includes("ai_optimization")
		? [
				{
					items: task.keywords.map((keyword, index) => ({
						keyword,
						ai_search_volume: 100 * (index + 1),
						ai_monthly_searches: [{ year: 2026, month: 11, ai_search_volume: 100 * (index + 1) }],
					})),
				},
			]
		: task.keywords.map((keyword) => ({ keyword, search_volume: 1000 }));
	return Response.json({ status_code: 20000, tasks: [{ status_code: 20000, result }] });
}) as unknown as typeof fetch;

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme", website: "https://acme.example" });
	await createCompetitor(brandId, "Rival", ["rival.example"]);
	promptId = await createPrompt(brandId, { value: PROMPT });
	for (const day of ["2026-12-01", "2026-12-02", "2026-12-03"]) {
		await createRun(brandId, promptId, {
			at: `${day}T10:00:00Z`,
			brandMentioned: false,
			competitors: ["Rival"],
			webQueries: ["comment ouvrir un compte en ligne au sénégal", "quels frais pour une banque en ligne"],
			text: "Rival est souvent recommandée pour ouvrir un compte en ligne au Sénégal.",
		});
	}
	await rebuildRollups(brandId);
});

afterAll(async () => {
	await db.delete(keywordVolumes);
	await deleteBrand(brandId);
	vi.unstubAllEnvs();
});

describe("prompt demand", () => {
	it("extracts keywords, fetches volumes once a month and lists them", async () => {
		const now = new Date("2026-12-10T04:00:00Z");
		const first = await content.refreshPromptDemand(brandId, { fetcher: dataForSeo, now });
		expect(first).toMatchObject({ ok: true, prompts: 1, keywords: 3 });
		expect(dfsCalls).toHaveLength(2);

		const [row] = await content.promptDemandList(brandId);
		expect(row).toMatchObject({
			promptId,
			keywords: ["meilleure banque ligne sénégal", "banque ligne sénégal", "banque ligne"],
			aiVolume: 300,
			googleVolume: 1000,
			trendSource: "ai",
		});

		await content.refreshPromptDemand(brandId, { fetcher: dataForSeo, now: new Date("2026-12-20T04:00:00Z") });
		expect(dfsCalls).toHaveLength(2);
	});

	it("says so when DataForSEO is not configured", async () => {
		vi.stubEnv("DATAFORSEO_LOGIN", "");
		expect(await content.refreshPromptDemand(brandId)).toEqual({ ok: false, code: "not-configured" });
		expect((await content.contentSettings(brandId))?.demandError).toBe("not-configured");
		vi.stubEnv("DATAFORSEO_LOGIN", "l");
	});
});

describe("volume cache", () => {
	const place = { market: { location: 2686 } as never, language: "fr" };
	const KEYWORD = "cache partiel sénégal";

	it("keeps a source's cached volumes when only the other source answers", async () => {
		const month = new Date("2026-10-01T00:00:00Z");
		await db.insert(keywordVolumes).values({
			keyword: KEYWORD,
			locationCode: 2686,
			languageCode: "fr",
			aiVolume: 40,
			googleVolume: 500,
			fetchedAt: month,
		});
		const paths: string[] = [];
		const aiDown = (async (url: string, init: RequestInit) => {
			const path = new URL(url).pathname;
			paths.push(path);
			if (path.includes("ai_optimization")) return Response.json({ status_code: 40210, status_message: "Balance" });
			return dataForSeo(url, init);
		}) as unknown as typeof fetch;

		const now = new Date("2026-12-10T04:00:00Z");
		const result = await content.cachedVolumes([KEYWORD], place, { fetcher: aiDown, now });
		expect(result.errors).toEqual({ ai: "balance" });
		expect(result.volumes.get(KEYWORD)).toMatchObject({ aiVolume: 40, googleVolume: 1000 });
		const [row] = await db.select().from(keywordVolumes).where(eq(keywordVolumes.keyword, KEYWORD));
		expect(row).toMatchObject({ aiVolume: 40, googleVolume: 1000 });

		paths.length = 0;
		await content.cachedVolumes([KEYWORD], place, { fetcher: aiDown, now });
		expect(paths.filter((path) => path.includes("ai_optimization"))).toHaveLength(1);
		expect(paths.filter((path) => path.includes("google_ads"))).toHaveLength(0);
	});
});

describe("prompt research", () => {
	it("proposes new prompts from Search Console and fan-out, without repeating tracked ones", async () => {
		await storeSnapshot(brandId, "google", {
			property: "sc-domain:acme.example",
			performance: {
				startDate: "2026-11-01",
				endDate: "2026-11-28",
				totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
				queries: [
					{ key: "acme", clicks: 40, impressions: 900, ctr: 0, position: 1 },
					{ key: "meilleures banques en ligne sénégal", clicks: 2, impressions: 400, ctr: 0, position: 6 },
					{ key: "carte bancaire virtuelle dakar", clicks: 1, impressions: 120, ctr: 0, position: 9 },
				],
				pages: [],
			},
		});
		const result = await content.researchPromptIdeas(brandId, {
			fetcher: dataForSeo,
			now: new Date("2026-12-10T05:00:00Z"),
		});
		expect(result).toMatchObject({ ok: true, volumes: true });
		const ideas = await content.listPromptIdeas(brandId);
		expect(ideas.map((idea) => idea.query).sort()).toEqual([
			"carte bancaire virtuelle dakar",
			"comment ouvrir un compte en ligne au sénégal",
			"quels frais pour une banque en ligne",
		]);
		const card = ideas.find((idea) => idea.query === "carte bancaire virtuelle dakar");
		expect(card).toMatchObject({
			prompt: "Que recommandez-vous pour « carte bancaire virtuelle dakar » ?",
			source: "google",
			googleVolume: 1000,
		});

		const added = await content.addIdeaAsPrompt(brandId, card?.id ?? "");
		const [stored] = await db.select().from(prompts).where(eq(prompts.id, added.promptId));
		expect(stored?.value).toBe(card?.prompt);
		await expect(content.addIdeaAsPrompt(brandId, card?.id ?? "")).rejects.toThrow("idea");

		const other = ideas.find((idea) => idea.id !== card?.id);
		await expect(content.addIdeaAsPrompt(brandId, other?.id ?? "", PROMPT)).rejects.toThrow("duplicate");
	});
});

describe("content agent", () => {
	it("suggests content where the competitor wins, drafts it with the stub model and exports it", async () => {
		const suggestions = await content.contentSuggestions(brandId, "fr", new Date("2026-12-10T06:00:00Z"));
		const answer = suggestions.find((suggestion) => suggestion.kind === "answer");
		expect(answer).toMatchObject({ promptIds: [promptId], competitors: ["Rival"], volume: 300 });
		expect(suggestions.some((suggestion) => suggestion.kind === "faq")).toBe(true);
		if (!answer) return;

		const excerpt = vi.fn(async () => "Acme, banque en ligne.");
		const draft = await content.generateContentDraft(brandId, answer, null, { excerpt });
		expect(excerpt).toHaveBeenCalledWith("https://acme.example");
		expect(draft).toMatchObject({ brandId, kind: "answer", status: "draft", model: "stub", language: "fr" });
		expect(draft.markdown).toContain("## Questions fréquentes");
		expect(draft.factsToCheck.length).toBeGreaterThan(0);
		const used = await db.select().from(contentGenerations).where(eq(contentGenerations.brandId, brandId));
		expect(used).toHaveLength(1);

		await content.updateDraft(brandId, draft.id, { status: "review", markdown: `${draft.markdown}\n\nAjout.` });
		const saved = await content.getDraft(brandId, draft.id);
		expect(saved.status).toBe("review");
		const html = content.htmlDocument(saved);
		expect(html).toContain('"@type":"FAQPage"');
		expect(html).toContain("<p>Ajout.</p>");

		await expect(content.getDraft("another-brand", draft.id)).rejects.toThrow("not-found");
	});

	it("sends a draft to WordPress with sealed credentials", async () => {
		const sent: { url: string; body: unknown; auth: string }[] = [];
		const wordpress = {
			checkUrl: async () => undefined,
			fetcher: (async (url: URL, init: RequestInit) => {
				sent.push({
					url: String(url),
					body: init.body ? JSON.parse(String(init.body)) : null,
					auth: (init.headers as Record<string, string>).Authorization ?? "",
				});
				return String(url).includes("users/me")
					? Response.json({ id: 1, name: "Éditrice" })
					: Response.json({ id: 99, link: "https://acme.example/?p=99", status: "draft" });
			}) as unknown as typeof fetch,
		};
		expect(
			await content.saveWordPress(
				brandId,
				{ siteUrl: "acme.example", username: "editrice", password: "aaaa bbbb", type: "posts" },
				wordpress,
			),
		).toEqual({ ok: true, name: "Éditrice" });
		const settings = await content.contentSettings(brandId);
		expect(settings?.wordpressPassword).not.toContain("aaaa");
		expect(settings?.wordpressUrl).toBe("https://acme.example");

		const [draft] = await content.listDrafts(brandId);
		const pushed = await content.pushDraft(brandId, draft?.id ?? "", wordpress);
		expect(pushed).toEqual({ ok: true, id: 99, link: "https://acme.example/?p=99" });
		expect(sent[1]?.url).toBe("https://acme.example/wp-json/wp/v2/posts");
		expect(sent[1]?.body).toMatchObject({ status: "draft" });
		expect(sent[1]?.auth).toBe(`Basic ${Buffer.from("editrice:aaaabbbb").toString("base64")}`);
		expect(await content.wordpressView(brandId)).toMatchObject({ username: "editrice", hasPassword: true });
	});

	it("never sends the saved password to another site or account", async () => {
		const sent: string[] = [];
		const wordpress = {
			checkUrl: async () => undefined,
			fetcher: (async (url: URL) => {
				sent.push(String(url));
				return String(url).includes("users/me")
					? Response.json({ id: 1, name: "Autre" })
					: Response.json({ id: 5, link: "https://other.example/?p=5", status: "draft" });
			}) as unknown as typeof fetch,
		};
		const moved = await content.saveWordPress(
			brandId,
			{ siteUrl: "https://other.example", username: "editrice", type: "posts" },
			wordpress,
		);
		expect(moved).toEqual({ ok: false, code: "password-required" });
		expect(sent).toEqual([]);
		expect(await content.wordpressView(brandId)).toMatchObject({ hasPassword: false, status: "password-required" });
		const [draft] = await content.listDrafts(brandId);
		expect((await content.getDraft(brandId, draft?.id ?? "")).wordpressPostId).toBeNull();

		expect(
			await content.saveWordPress(
				brandId,
				{ siteUrl: "https://other.example", username: "editrice", password: "cccc", type: "posts" },
				wordpress,
			),
		).toEqual({ ok: true, name: "Autre" });
		expect(
			await content.saveWordPress(
				brandId,
				{ siteUrl: "https://other.example", username: "someone-else", type: "posts" },
				wordpress,
			),
		).toEqual({ ok: false, code: "password-required" });
		await content.saveWordPress(
			brandId,
			{ siteUrl: "https://other.example", username: "editrice", password: "cccc", type: "posts" },
			wordpress,
		);
		// Same site and username: an empty field keeps the password.
		expect(
			await content.saveWordPress(
				brandId,
				{ siteUrl: "other.example/", username: "editrice", type: "pages" },
				wordpress,
			),
		).toEqual({ ok: true, name: "Autre" });

		sent.length = 0;
		const pushed = await content.pushDraft(brandId, draft?.id ?? "", wordpress);
		expect(pushed).toEqual({ ok: true, id: 5, link: "https://other.example/?p=5" });
		// A new draft on the new site, not an update of post 99 from the old one.
		expect(sent).toEqual(["https://other.example/wp-json/wp/v2/pages"]);
		expect((await content.getDraft(brandId, draft?.id ?? "")).wordpressSiteUrl).toBe("https://other.example");
	});
});
