import { afterEach, describe, expect, it } from "vitest";
import { type Market, marketFor } from "../search-engines/ranks";
import { demandFor, trendChange } from "./demand";
import { stubDraft, validateDraft } from "./draft";
import { suggestContent } from "./gaps";
import { candidatesFrom } from "./ideas";
import { dedupe, extractKeywords, isDuplicate, questionFrom, signature } from "./keywords";
import { articleHtml, faqJsonLd, htmlDocument, markdownToHtml, parseFaq } from "./markdown";
import { monthlyLimit } from "./quota";
import { AI_VOLUME_PATH, fetchVolumes, GOOGLE_VOLUME_PATH } from "./volumes";
import { normalizeSiteUrl, pushToWordPress, WordPressError } from "./wordpress";

const senegal = { market: marketFor("SN") as Market, language: "fr" };

describe("keyword extraction", () => {
	it("keeps what people would type, without question words or articles", () => {
		expect(extractKeywords("Quelle est la meilleure banque en ligne au Sénégal pour les étudiants ?")).toEqual([
			"meilleure banque ligne sénégal étudiants",
			"banque ligne sénégal étudiants",
			"banque ligne",
		]);
		expect(extractKeywords("Où trouver l'assurance auto la moins chère à Dakar en 2026 ?")).toEqual([
			"assurance auto moins chère dakar",
			"assurance auto dakar",
			"assurance auto",
		]);
		expect(extractKeywords("What is the best CRM for small businesses?")).toEqual([
			"best crm small businesses",
			"crm small businesses",
			"crm small",
		]);
	});

	it("stays within what Google Ads accepts and returns nothing for an empty question", () => {
		const long = extractKeywords(`Comment ${"choisir un très long fournisseur ".repeat(10)}?`);
		expect(long.every((keyword) => keyword.length <= 80 && keyword.split(" ").length <= 10)).toBe(true);
		expect(extractKeywords("Que pouvez-vous me dire ?")).toEqual([]);
		expect(extractKeywords("Prix ⚡️ du forfait 4G (Orange) !")).toEqual(["prix forfait 4g orange", "prix forfait"]);
	});
});

describe("deduplication", () => {
	it("treats reworded questions as the same and different subjects as new", () => {
		const existing = [signature("Quelle est la meilleure banque en ligne au Sénégal ?")];
		expect(isDuplicate("meilleures banques en ligne Sénégal", existing)).toBe(true);
		expect(isDuplicate("Quelles banques en ligne au Sénégal ?", existing)).toBe(true);
		expect(isDuplicate("Comment ouvrir un compte bancaire au Sénégal ?", existing)).toBe(false);
	});

	it("keeps the first of each group and drops what is already tracked", () => {
		const kept = dedupe(
			["assurance auto dakar", "assurances auto à Dakar", "mutuelle santé dakar", "crédit immobilier abidjan"],
			(text) => text,
			["Quel crédit immobilier choisir à Abidjan ?"],
		);
		expect(kept).toEqual(["assurance auto dakar", "mutuelle santé dakar"]);
	});

	it("turns a search into a question without inventing details", () => {
		expect(questionFrom("comment ouvrir un compte orange money", "fr")).toBe("Comment ouvrir un compte orange money ?");
		expect(questionFrom("assurance auto dakar", "fr")).toBe("Que recommandez-vous pour « assurance auto dakar » ?");
		expect(questionFrom("best crm for agencies", "en")).toBe("What do you recommend for best crm for agencies?");
	});
});

describe("prompt research candidates", () => {
	it("merges sources, drops the brand's own name and sorts by signal", () => {
		const candidates = candidatesFrom({
			brandTerms: ["Acme Banque"],
			google: {
				property: "sc-domain:acme.example",
				performance: {
					startDate: "",
					endDate: "",
					totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
					queries: [
						{ key: "acme banque", clicks: 5, impressions: 900, ctr: 0, position: 1 },
						{ key: "banque en ligne sénégal", clicks: 1, impressions: 300, ctr: 0, position: 8 },
					],
					pages: [],
				},
			},
			bing: {
				siteUrl: "",
				queries: [{ query: "Banque en ligne Sénégal", clicks: 0, impressions: 50, position: 4 }],
				links: { total: 0, sample: [] } as never,
			},
			fanout: [{ query: "frais compte bancaire dakar", runs: 12 }],
		});
		expect(candidates.map((candidate) => [candidate.query, candidate.signal])).toEqual([
			["banque en ligne sénégal", 350],
			["frais compte bancaire dakar", 12],
		]);
	});
});

describe("DataForSEO volumes", () => {
	afterEach(() => {
		delete process.env.DATAFORSEO_LOGIN;
		delete process.env.DATAFORSEO_PASSWORD;
	});

	function envelope(result: unknown[]) {
		return { status_code: 20000, tasks: [{ status_code: 20000, result }] };
	}

	it("reads AI and Google volumes with their 12-month trends", async () => {
		process.env.DATAFORSEO_LOGIN = "me@x.com";
		process.env.DATAFORSEO_PASSWORD = "pw";
		const bodies: Record<string, unknown> = {};
		const fetcher = (async (url: string, init: RequestInit) => {
			const path = new URL(url).pathname.replace("/v3", "");
			bodies[path] = JSON.parse(String(init.body));
			if (path === AI_VOLUME_PATH) {
				return Response.json(
					envelope([
						{
							location_code: 2686,
							language_code: "fr",
							items: [
								{
									keyword: "banque ligne sénégal",
									ai_search_volume: 140,
									ai_monthly_searches: [
										{ year: 2026, month: 11, ai_search_volume: 150 },
										{ year: 2026, month: 10, ai_search_volume: 130 },
									],
								},
							],
						},
					]),
				);
			}
			return Response.json(
				envelope([
					{
						keyword: "banque ligne sénégal",
						search_volume: 880,
						monthly_searches: [{ year: 2026, month: 11, search_volume: 900 }],
					},
					{ keyword: "banque ligne", search_volume: null, monthly_searches: null },
				]),
			);
		}) as unknown as typeof fetch;

		const result = await fetchVolumes(["Banque ligne sénégal", "banque ligne"], senegal, fetcher);
		expect(bodies[AI_VOLUME_PATH]).toEqual([
			{ keywords: ["banque ligne sénégal", "banque ligne"], location_code: 2686, language_code: "fr" },
		]);
		expect(bodies[GOOGLE_VOLUME_PATH]).toEqual(bodies[AI_VOLUME_PATH]);
		expect(result.volumes.get("banque ligne sénégal")).toEqual({
			keyword: "banque ligne sénégal",
			aiVolume: 140,
			aiTrend: [
				{ year: 2026, month: 10, volume: 130 },
				{ year: 2026, month: 11, volume: 150 },
			],
			googleVolume: 880,
			googleTrend: [{ year: 2026, month: 11, volume: 900 }],
		});
		expect(result.volumes.get("banque ligne")).toMatchObject({ aiVolume: null, googleVolume: null });
		expect(result.errors).toEqual({});
		expect(result.costUsd).toBeCloseTo(0.01 + 0.0002 + 0.09);
	});

	it("keeps Google volumes when AI data does not cover the market", async () => {
		process.env.DATAFORSEO_LOGIN = "me@x.com";
		process.env.DATAFORSEO_PASSWORD = "pw";
		const fetcher = (async (url: string) =>
			new URL(url).pathname.includes("ai_optimization")
				? Response.json({ status_code: 20000, tasks: [{ status_code: 40501, status_message: "Invalid Field" }] })
				: Response.json(envelope([{ keyword: "assurance auto", search_volume: 70 }]))) as unknown as typeof fetch;
		const result = await fetchVolumes(["assurance auto"], senegal, fetcher);
		expect(result.errors).toEqual({ ai: "invalid" });
		expect(result.volumes.get("assurance auto")).toMatchObject({ aiVolume: null, googleVolume: 70 });
	});

	it("asks for every keyword beyond a thousand, in batches, and adds up their cost", async () => {
		process.env.DATAFORSEO_LOGIN = "me@x.com";
		process.env.DATAFORSEO_PASSWORD = "pw";
		const batches: Record<string, number[]> = { ai: [], google: [] };
		const fetcher = (async (url: string, init: RequestInit) => {
			const [task] = JSON.parse(String(init.body)) as [{ keywords: string[] }];
			if (new URL(url).pathname.includes("ai_optimization")) {
				batches.ai.push(task.keywords.length);
				return Response.json(envelope([{ items: task.keywords.map((keyword) => ({ keyword, ai_search_volume: 5 })) }]));
			}
			batches.google.push(task.keywords.length);
			return Response.json(envelope(task.keywords.map((keyword) => ({ keyword, search_volume: 7 }))));
		}) as unknown as typeof fetch;
		const keywords = Array.from({ length: 2500 }, (_, index) => `mot ${index}`);

		const result = await fetchVolumes(keywords, senegal, fetcher);

		expect(batches).toEqual({ ai: [1000, 1000, 500], google: [1000, 1000, 500] });
		expect(result.volumes.size).toBe(2500);
		expect(result.volumes.get("mot 2499")).toMatchObject({ aiVolume: 5, googleVolume: 7 });
		expect(result.costUsd).toBeCloseTo(3 * 0.01 + 2500 * 0.0001 + 3 * 0.09);
	});

	it("keeps the batches that succeeded when a later one fails", async () => {
		process.env.DATAFORSEO_LOGIN = "me@x.com";
		process.env.DATAFORSEO_PASSWORD = "pw";
		let googleCalls = 0;
		const fetcher = (async (url: string, init: RequestInit) => {
			const [task] = JSON.parse(String(init.body)) as [{ keywords: string[] }];
			if (new URL(url).pathname.includes("ai_optimization")) {
				return Response.json(envelope([{ items: task.keywords.map((keyword) => ({ keyword, ai_search_volume: 5 })) }]));
			}
			googleCalls += 1;
			if (googleCalls === 2) return Response.json({ status_code: 40210, status_message: "Insufficient balance" });
			return Response.json(envelope(task.keywords.map((keyword) => ({ keyword, search_volume: 7 }))));
		}) as unknown as typeof fetch;
		const keywords = Array.from({ length: 1500 }, (_, index) => `mot ${index}`);

		const result = await fetchVolumes(keywords, senegal, fetcher);

		expect(result.errors).toEqual({ google: "balance" });
		expect(result.volumes.get("mot 0")).toMatchObject({ googleVolume: 7 });
		expect(result.volumes.get("mot 1499")).toMatchObject({ aiVolume: 5, googleVolume: null });
		expect(result.costUsd).toBeCloseTo(2 * 0.01 + 1500 * 0.0001 + 0.09);
	});

	it("fails with the account's error when both sources fail", async () => {
		process.env.DATAFORSEO_LOGIN = "me@x.com";
		process.env.DATAFORSEO_PASSWORD = "pw";
		const fetcher = (async () =>
			Response.json({ status_code: 40210, status_message: "Insufficient balance" })) as unknown as typeof fetch;
		await expect(fetchVolumes(["x y"], senegal, fetcher)).rejects.toMatchObject({ code: 40210 });
	});

	it("gives a prompt the demand of its strongest keyword, and a trend", () => {
		const volumes = new Map([
			[
				"a b",
				{
					keyword: "a b",
					aiVolume: 20,
					aiTrend: [],
					googleVolume: 500,
					googleTrend: [{ year: 2026, month: 1, volume: 500 }],
				},
			],
			[
				"a",
				{
					keyword: "a",
					aiVolume: 90,
					aiTrend: [{ year: 2026, month: 1, volume: 90 }],
					googleVolume: 100,
					googleTrend: [],
				},
			],
		]);
		expect(demandFor(["a b", "a"], volumes)).toEqual({
			aiVolume: 90,
			googleVolume: 500,
			trend: [{ year: 2026, month: 1, volume: 90 }],
			trendSource: "ai",
		});
		const months = [10, 10, 10, 20, 20, 20].map((volume, month) => ({ year: 2026, month: month + 1, volume }));
		expect(trendChange(months)).toBe(1);
		expect(trendChange(months.slice(0, 4))).toBeNull();
	});
});

describe("content suggestions", () => {
	it("proposes answer pages, a comparison and an FAQ where competitors win", () => {
		const suggestions = suggestContent({
			locale: "fr",
			visibility: [
				{
					promptId: "p1",
					value: "Meilleure banque en ligne au Sénégal ?",
					runs: 10,
					brandRuns: 1,
					competitorRuns: 8,
					competitors: [{ name: "Rival", runs: 8 }],
				},
				{
					promptId: "p2",
					value: "Acme ou Rival : quelle banque choisir ?",
					runs: 4,
					brandRuns: 0,
					competitorRuns: 4,
					competitors: [{ name: "Rival", runs: 4 }],
				},
				{ promptId: "p3", value: "Acme est-elle fiable ?", runs: 10, brandRuns: 9, competitorRuns: 2, competitors: [] },
			],
			fanout: [
				{ query: "comment ouvrir un compte en ligne au sénégal", runs: 5, promptIds: ["p1"] },
				{ query: "quels frais pour un compte en ligne", runs: 3, promptIds: ["p1"] },
			],
			ownPages: [{ url: "https://acme.example/tarifs", citations: 12, prompts: ["Combien coûte Acme ?"] }],
			opportunities: [{ category: "outreach", title: "Get listed", why: "", relatedPrompts: [] }],
			volumes: new Map([["p2", 300]]),
		});
		expect(suggestions.map((s) => s.kind)).toEqual(["comparison", "answer", "faq", "update"]);
		expect(suggestions[1]).toMatchObject({
			questions: [
				"Meilleure banque en ligne au Sénégal ?",
				"comment ouvrir un compte en ligne au sénégal",
				"quels frais pour un compte en ligne",
			],
			competitors: ["Rival"],
			reason: "Votre marque est citée dans 10 % des réponses, Rival dans 80 %.",
		});
		expect(suggestions[3]).toMatchObject({ targetUrl: "https://acme.example/tarifs", title: "Mettre à jour /tarifs" });
	});
});

const context = {
	kind: "answer" as const,
	brandName: "Acme",
	website: "https://acme.example",
	description: "",
	tone: "",
	language: "fr",
	suggestionTitle: "Page de réponse : banque en ligne",
	questions: ["Quelle banque en ligne choisir au Sénégal ?", "Quels frais pour un compte en ligne ?"],
	competitors: ["Rival"],
	targetUrl: null,
	siteExcerpt: "",
	aiExcerpts: [],
};

describe("draft validation", () => {
	const valid = {
		title: "Choisir une banque en ligne au Sénégal",
		metaDescription: "Ce qu’il faut comparer.",
		markdown: `${"Introduction claire et directe. ".repeat(8)}\n\n## Les critères\n\nFrais de tenue de compte : [à compléter]. Ouverture en 48 h.`,
		faq: [{ question: "Combien coûte un compte ?", answer: "Le prix est à vérifier auprès d’Acme." }],
		factsToCheck: ["Délai d’ouverture du compte"],
	};

	it("appends the FAQ section and lists every figure to check", () => {
		const result = validateDraft(valid, context);
		if (!result.ok) throw new Error(result.problems.join());
		expect(result.draft.markdown).toContain("## Questions fréquentes\n\n### Combien coûte un compte ?");
		expect(parseFaq(result.draft.markdown)).toEqual([
			{ question: "Combien coûte un compte ?", answer: "Le prix est à vérifier auprès d’Acme." },
		]);
		expect(result.draft.factsToCheck).toEqual(["Délai d’ouverture du compte", "Vérifier le chiffre « 48 »."]);
	});

	it("rejects output that misses fields, headings or carries markup", () => {
		expect(validateDraft({ ...valid, title: undefined }, context)).toMatchObject({ ok: false });
		expect(validateDraft({ ...valid, markdown: "x".repeat(300) }, context)).toEqual({
			ok: false,
			problems: ["markdown: needs ## section headings"],
		});
		const scripted = validateDraft({ ...valid, markdown: `${valid.markdown}<script>alert(1)</script>` }, context);
		expect(scripted).toMatchObject({ ok: false });
		expect(validateDraft(valid, { ...context, kind: "faq" })).toMatchObject({ ok: false });
	});

	it("asks the editor to check figures in French only for a French-speaking market", () => {
		const check = (language: string) => {
			const result = validateDraft(valid, { ...context, language });
			if (!result.ok) throw new Error(result.problems.join());
			return result.draft.factsToCheck.at(-1);
		};
		expect(check("fr")).toBe("Vérifier le chiffre « 48 ».");
		for (const language of ["de", "es", "ja", "en"]) expect(check(language)).toBe("Check the figure “48”.");
	});

	it("builds a valid stub draft with no network", () => {
		const result = validateDraft(stubDraft(context), context);
		expect(result.ok).toBe(true);
	});
});

describe("markdown export", () => {
	it("escapes text and keeps only safe links", () => {
		const html = markdownToHtml(
			"# Titre <b>\n\nUn **gras** et *italique* avec [lien](https://acme.example/a?b=1&c=2) et [piège](javascript:alert).\n\n- un\n- deux\n\n1. premier\n2. second\n\n| A | B |\n|---|---|\n| 1 | <i> |",
		);
		expect(html).toBe(
			[
				"<h1>Titre &lt;b&gt;</h1>",
				'<p>Un <strong>gras</strong> et <em>italique</em> avec <a href="https://acme.example/a?b=1&amp;c=2">lien</a> et piège.</p>',
				"<ul><li>un</li><li>deux</li></ul>",
				"<ol><li>premier</li><li>second</li></ol>",
				"<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>&lt;i&gt;</td></tr></tbody></table>",
			].join("\n"),
		);
	});

	it("adds FAQPage JSON-LD that cannot close its script element", () => {
		const markdown = "## Questions fréquentes\n\n### Est-ce sûr ?\n\nOui </script><script>alert(1)</script>";
		const jsonLd = faqJsonLd(parseFaq(markdown));
		expect(jsonLd).toMatchObject({ "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Est-ce sûr ?" }] });
		const html = articleHtml(markdown);
		expect(html.match(/<script/g)).toHaveLength(1);
		expect(html).toContain("\\u003c/script>");
		expect(htmlDocument({ title: "A & B", metaDescription: '"x"', markdown, language: "fr" })).toContain(
			'<title>A &amp; B</title>\n<meta name="description" content="&quot;x&quot;">',
		);
	});
});

describe("WordPress", () => {
	const credentials = {
		siteUrl: "https://blog.acme.example/site/",
		username: "editor",
		password: "abcd efgh ijkl",
		type: "posts" as const,
	};
	const deps = (handler: (url: string, init: RequestInit) => Response) => {
		const calls: { url: string; init: RequestInit }[] = [];
		return {
			calls,
			deps: {
				checkUrl: async () => undefined,
				fetcher: (async (url: URL, init: RequestInit) => {
					calls.push({ url: String(url), init });
					return handler(String(url), init);
				}) as unknown as typeof fetch,
			},
		};
	};

	it("requires HTTPS and refuses addresses that aren't web sites", () => {
		expect(() => normalizeSiteUrl("http://acme.example")).toThrow(WordPressError);
		expect(() => normalizeSiteUrl("ftp://acme.example")).toThrow(WordPressError);
		expect(normalizeSiteUrl("acme.example/blog/?x=1")).toBe("https://acme.example/blog");
	});

	it("creates a draft with an application password", async () => {
		const { calls, deps: wpDeps } = deps(() =>
			Response.json({ id: 42, link: "https://blog.acme.example/site/?p=42", status: "draft" }, { status: 201 }),
		);
		const pushed = await pushToWordPress(
			credentials,
			{ title: "Titre", content: "<p>Corps</p>", excerpt: "Résumé" },
			null,
			wpDeps,
		);
		expect(pushed).toEqual({ id: 42, link: "https://blog.acme.example/site/?p=42", status: "draft" });
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe("https://blog.acme.example/site/wp-json/wp/v2/posts");
		expect(calls[0]?.init.method).toBe("POST");
		expect(calls[0]?.init.redirect).toBe("manual");
		expect((calls[0]?.init.headers as Record<string, string> | undefined)?.Authorization).toBe(
			`Basic ${Buffer.from("editor:abcdefghijkl").toString("base64")}`,
		);
		expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
			title: "Titre",
			content: "<p>Corps</p>",
			status: "draft",
			excerpt: "Résumé",
		});
	});

	it("updates its own draft but never a post already published", async () => {
		const draft = deps((_url, init) =>
			init.method === "GET"
				? Response.json({ id: 7, status: "draft" })
				: Response.json({ id: 7, link: "l", status: "draft" }),
		);
		await pushToWordPress({ ...credentials, type: "pages" }, { title: "T", content: "C", excerpt: "E" }, 7, draft.deps);
		expect(draft.calls.map((call) => `${call.init.method} ${call.url}`)).toEqual([
			"GET https://blog.acme.example/site/wp-json/wp/v2/pages/7?context=edit",
			"POST https://blog.acme.example/site/wp-json/wp/v2/pages/7",
		]);
		expect(JSON.parse(String(draft.calls[1]?.init.body))).toEqual({ title: "T", content: "C", status: "draft" });

		const published = deps(() => Response.json({ id: 7, status: "publish" }));
		await expect(
			pushToWordPress(credentials, { title: "T", content: "C", excerpt: "" }, 7, published.deps),
		).rejects.toMatchObject({ code: "published" });
		expect(published.calls).toHaveLength(1);
	});

	it("makes a new draft when the earlier post was binned or deleted", async () => {
		for (const gone of [Response.json({ id: 7, status: "trash" }), new Response("{}", { status: 404 })]) {
			const binned = deps((_url, init) =>
				init.method === "GET" ? gone.clone() : Response.json({ id: 8, link: "l", status: "draft" }, { status: 201 }),
			);
			const pushed = await pushToWordPress(credentials, { title: "T", content: "C", excerpt: "" }, 7, binned.deps);
			expect(pushed.id).toBe(8);
			expect(binned.calls.map((call) => `${call.init.method} ${call.url}`)).toEqual([
				"GET https://blog.acme.example/site/wp-json/wp/v2/posts/7?context=edit",
				"POST https://blog.acme.example/site/wp-json/wp/v2/posts",
			]);
		}
	});

	it("explains refusals", async () => {
		const push = (status: number) =>
			pushToWordPress(
				credentials,
				{ title: "T", content: "C", excerpt: "" },
				null,
				deps(() => new Response("{}", { status })).deps,
			).catch((error: WordPressError) => error.code);
		expect(await push(401)).toBe("credentials");
		expect(await push(403)).toBe("forbidden");
		expect(await push(404)).toBe("no-rest");
		expect(await push(301)).toBe("redirect");
		const html = deps(() => new Response("<html></html>", { status: 200 }));
		await expect(
			pushToWordPress(credentials, { title: "T", content: "C", excerpt: "" }, null, html.deps),
		).rejects.toMatchObject({ code: "no-rest" });
	});
});

describe("generation allowance", () => {
	const base = {
		unlimited: false,
		planKey: "pro" as const,
		standing: "active" as const,
		trackingActive: true,
		maxBrands: 2,
		maxPrompts: 150,
		platformMenu: null,
		platformPicks: 4,
		standardRunsPerDay: 4,
		replication: null,
		premiumPool: 0,
		premiumRunsPerDay: 1,
	};

	it("follows the plan, gives custom plans Business's and nothing without a live plan", () => {
		expect(monthlyLimit(base)).toBe(40);
		expect(monthlyLimit({ ...base, planKey: "custom" })).toBe(100);
		expect(monthlyLimit({ ...base, planKey: null })).toBe(0);
		expect(monthlyLimit({ ...base, trackingActive: false, standing: "paused" })).toBe(0);
		expect(monthlyLimit({ ...base, unlimited: true })).toBeNull();
	});
});
