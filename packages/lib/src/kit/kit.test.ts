import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { stubDraft, validateDraft } from "../content/draft";
import { pageFromDraft } from "./agent";
import { assetProblems, promptShape } from "./assets";
import { KIT_CATALOG, KIT_CATEGORIES, recommendation, samePhone } from "./catalog";
import { adviceOnly, kitPayloads } from "./contract";
import { kitArchive } from "./guide";
import { buildFaqPage, buildOrganization, parsePrice, validateJsonLd } from "./jsonld";
import { effectOf } from "./measure";
import { answerFromFacts, slugify } from "./pages";
import { buildPlan } from "./plan";
import type { KitSignals, PageScan } from "./signals";
import { analyzePage, countStatistics, pickPages, scanSite } from "./site-scan";
import { draftAssets } from "./store";
import { isPlaceholder, yearIn } from "./texts";
import { findWikidataItem } from "./wikidata";
import { buildZip, UnsafeZipNameError } from "./zip";

const HOSTILE_LEVELS = 1_000;
const FAST_MS = 1_000;
const OK = 200;

interface Fixture {
	pageDefaults: Omit<PageScan, "url" | "kind">;
	signals: Omit<KitSignals, "site"> & { site: { origin: string; sitemapUrls: string[]; pages: Partial<PageScan>[] } };
	pricingPage: Partial<PageScan>;
	effect: {
		doneAt: string;
		early: string;
		later: string;
		before: { from: string; to: string; runs: number; brandRuns: number };
		after: { from: string; to: string; runs: number; brandRuns: number };
		thin: { from: string; to: string; runs: number; brandRuns: number };
		expected: Record<string, unknown>;
	};
	reviewsEnough: number;
	pricingHtml: string;
	zip: Record<
		| "endCount"
		| "endOffset"
		| "centralSize"
		| "centralNameLength"
		| "centralLocalOffset"
		| "centralHeader"
		| "localNameLength"
		| "localHeader",
		number
	>;
}

const fixture = JSON.parse(readFileSync(new URL("./kit.fixture.json", import.meta.url), "utf8")) as Fixture;
const MIN_RECOMMENDATIONS = 60;
const MIN_ASSETS = 20;

function page(values: Partial<PageScan>): PageScan {
	return { url: "", kind: "other", ...fixture.pageDefaults, ...values };
}

function signals(overrides: Partial<KitSignals> = {}): KitSignals {
	const base = fixture.signals;
	return { ...base, site: { ...base.site, pages: base.site.pages.map(page) }, ...overrides };
}

function withPages(...pages: Partial<PageScan>[]): Partial<KitSignals> {
	const site = signals().site;
	if (!site) throw new Error("fixture has a site");
	return { site: { ...site, pages: pages.map(page) } };
}

const context = { description: "" };

function stateOf(id: string, input = signals()) {
	const item = recommendation(id);
	if (!item) throw new Error(`unknown ${id}`);
	return item.evaluate(input);
}

describe("catalog", () => {
	it("holds at least 60 recommendations with stable, unique ids and sources", () => {
		const ids = KIT_CATALOG.map((item) => item.id);
		expect(ids.length).toBeGreaterThanOrEqual(MIN_RECOMMENDATIONS);
		expect(new Set(ids).size).toBe(ids.length);
		expect(KIT_CATALOG.every((item) => item.sources.length > 0)).toBe(true);
		expect(new Set(KIT_CATALOG.map((item) => item.category))).toEqual(new Set(KIT_CATEGORIES));
	});

	it("only depends on recommendations that exist", () => {
		const ids = new Set(KIT_CATALOG.map((item) => item.id));
		expect(KIT_CATALOG.flatMap((item) => item.dependsOn ?? []).filter((id) => !ids.has(id))).toEqual([]);
	});
});

describe("triggers", () => {
	it("flags the questions lost to a competitor, with the prompts to measure", () => {
		const evaluation = stateOf("content-answer-pages");
		expect(evaluation.state).toBe("triggered");
		expect(evaluation.promptIds).toEqual(["p1"]);
		expect(evaluation.evidence?.fr).toContain("%");
		expect(stateOf("content-comparison-pages").promptIds).toEqual(["p2"]);
		expect(stateOf("content-best-of-local").promptIds).toEqual(["p3"]);
	});

	it("reads the site: no FAQ, no pricing page, no About page, no Organization markup", () => {
		const missing = ["content-faq-page", "content-pricing-page", "content-about-entity", "entity-organization-jsonld"];
		expect(missing.map((id) => stateOf(id).state)).toEqual(missing.map(() => "triggered"));
		const withPricing = signals(withPages(...fixture.signals.site.pages, fixture.pricingPage));
		expect(stateOf("content-pricing-page", withPricing).state).toBe("ok");
		expect(stateOf("entity-organization-jsonld", withPricing).state).toBe("ok");
	});

	it("catches a phone on the site that differs from the reference facts", () => {
		const evaluation = stateOf("local-nap-consistency");
		const sitePhone = fixture.signals.site.pages[0]?.phones?.[0] ?? "";
		expect(evaluation.state).toBe("triggered");
		expect(evaluation.evidence?.fr).toContain(sitePhone);
		const fixed = signals(withPages({ url: "https://acme.example/", kind: "home", phones: ["0711223344"] }));
		expect(stateOf("local-nap-consistency", fixed).state).toBe("ok");
	});

	it("flags few reviews, no Google profile and absence from Wikidata", () => {
		expect(stateOf("local-reviews").state).toBe("triggered");
		expect(stateOf("local-gbp").state).toBe("triggered");
		expect(stateOf("entity-wikidata").state).toBe("triggered");
		expect(stateOf("entity-wikidata", signals({ wikidata: null })).state).toBe("unknown");
		expect(stateOf("local-reviews", signals({ profile: { reviewCount: fixture.reviewsEnough } })).state).toBe("ok");
	});

	it("does not apply local recommendations to an online store", () => {
		const store = signals({ profile: { businessType: "ecommerce" } });
		expect(stateOf("local-gbp", store).state).toBe("na");
		expect(stateOf("ecom-product-feed", store).state).toBe("triggered");
	});

	it("follows the technical audit and says when it has not run", () => {
		expect(stateOf("tech-answer-crawlers").evidence?.fr).toContain("OAI-SearchBot");
		expect(stateOf("tech-llms-txt").state).toBe("triggered");
		expect(stateOf("tech-sitemap").state).toBe("ok");
		expect(stateOf("tech-answer-crawlers", signals({ audit: null })).state).toBe("unknown");
	});

	it("sorts prompts by shape", () => {
		expect(promptShape("X vs Y")).toBe("comparison");
		expect(promptShape("Meilleur plombier à Dakar")).toBe("best");
		expect(promptShape("Comment déclarer ses impôts ?")).toBe("howto");
		expect(promptShape("C'est quoi le GEO ?")).toBe("definition");
	});
});

const DIGITS = "0123456789";
const MIN_FIGURE_DIGITS = 2;

/** Every run of two digits or more in a value: "45 000 FCFA" → ["45", "000"]. */
function numbersIn(value: unknown): string[] {
	const text = JSON.stringify(value);
	return [...text]
		.map((char) => (DIGITS.includes(char) ? char : " "))
		.join("")
		.split(" ")
		.filter((run) => run.length >= MIN_FIGURE_DIGITS);
}

describe("assets", () => {
	const drafts = draftAssets(signals(), context);

	it("are all valid against the shared contract", () => {
		expect(drafts.length).toBeGreaterThan(MIN_ASSETS);
		const invalid = drafts.filter((asset) => !kitPayloads[asset.kind].safeParse(asset.payload).success);
		expect(invalid.map((asset) => asset.title)).toEqual([]);
	});

	it("produce valid schema.org JSON-LD with only verified values", () => {
		const blocks = drafts.filter((asset) => asset.kind === "jsonld" || asset.kind === "local-business");
		const jsonOf = (asset: (typeof blocks)[number]) => (asset.payload as { json: Record<string, unknown> }).json;
		expect(blocks.map((asset) => jsonOf(asset)["@type"])).toEqual(
			expect.arrayContaining(["Organization", "LocalBusiness", "Person", "Service", "BreadcrumbList", "Article"]),
		);
		expect(blocks.flatMap((asset) => validateJsonLd(jsonOf(asset)))).toEqual([]);
		const organization = buildOrganization(signals()).json;
		expect(organization.telephone).toBe("+225 07 11 22 33 44");
		expect(organization.legalName).toBe("Acme Nettoyage SARL");
		expect(buildOrganization(signals({ facts: [] })).json).not.toHaveProperty("foundingDate");
	});

	it("never invent a figure: every number comes from the data or the fixed templates", () => {
		const bare = signals({
			facts: signals().facts.map((item) => ({ ...item, value: "valeur sans chiffre" })),
			prompts: [],
			citedDomains: [],
			citedSources: [],
			accuracyErrors: [],
			fanout: [],
			searchQueries: [],
		});
		// A founding year adds the Wikidata property P571 (inception): an identifier, not a figure.
		const dated = signals({
			...bare,
			facts: [{ category: "founded", label: "Création", value: "1900", evidence: "" }],
		});
		const template = new Set([...numbersIn(draftAssets(bare, context)), ...numbersIn(draftAssets(dated, context))]);
		const data = new Set(numbersIn(signals()));
		expect(numbersIn(drafts).filter((number) => !template.has(number) && !data.has(number))).toEqual([]);
	});

	it("keep unknown facts as visible placeholders, which block applying them", () => {
		const gbp = drafts.find((asset) => asset.recommendationKey === "local-gbp");
		expect(JSON.stringify(gbp?.payload)).toContain("[à compléter");
		const faq = drafts.find((asset) => asset.kind === "faq");
		expect(assetProblems("faq", faq?.payload)).toContain("placeholder");
		const unanswered = buildFaqPage([{ question: "Prix ?", answer: "[à compléter : prix]" }]).json;
		expect(assetProblems("jsonld", { scope: "site", json: unanswered })).not.toEqual([]);
	});

	it("answer FAQ questions from the facts when one fits", () => {
		expect(answerFromFacts("Quels sont vos horaires ?", signals().facts)).toContain("Lun–Sam 8h–18h");
		expect(answerFromFacts("Pourquoi vous ?", signals().facts)).toBeNull();
	});

	it("draft Wikidata statements sourced by the official site, never a guessed date", () => {
		const statements = drafts.find((asset) => asset.recommendationKey === "entity-wikidata");
		const content = String((statements?.payload as { content?: string } | undefined)?.content);
		expect(content).toContain('P856\t"https://acme.example/"');
		expect(content).toContain("P17\tQ1008");
		expect(content).toContain("+2016-00-00T00:00:00Z/9");
		expect(yearIn("créée il y a longtemps")).toBeNull();
	});

	it("list the directories AI cites before the fixed ones, leaving out competitors", () => {
		const csv = drafts.find((asset) => asset.title.includes("tableur"));
		const content = String((csv?.payload as { content?: string } | undefined)?.content);
		expect(content.indexOf("abidjan.net")).toBeLessThan(content.indexOf("goafricaonline.com"));
		expect(content).not.toContain("brillant.example");
	});

	it("turn a content-agent draft into a page with its FAQ markup, inventing nothing in stub mode", () => {
		const raw = stubDraft({
			kind: "answer",
			brandName: "Acme",
			website: "https://acme.example",
			description: "",
			tone: "",
			language: "fr",
			suggestionTitle: "Quel nettoyage choisir ?",
			questions: ["Quel nettoyage choisir ?", "Combien de passages par semaine ?", "Faut-il un contrat ?"],
			competitors: [],
			targetUrl: null,
			siteExcerpt: "",
			aiExcerpts: [],
		});
		const checked = validateDraft(raw, { kind: "answer", language: "fr" });
		if (!checked.ok) throw new Error(checked.problems.join(", "));
		const payload = pageFromDraft(checked.draft);
		expect(kitPayloads.page.safeParse(payload).success).toBe(true);
		expect(payload.jsonld?.[0]?.["@type"]).toBe("FAQPage");
		expect(numbersIn(payload)).toEqual([]);
		expect(isPlaceholder(payload.markdown)).toBe(true);
	});

	it("parse plain prices only", () => {
		expect(parsePrice("45 000 FCFA")).toEqual({ price: "45000", currency: "XOF" });
		expect(parsePrice("dès 45 000 FCFA")).toBeNull();
		expect(parsePrice("sur devis")).toBeNull();
	});
});

describe("JSON-LD validation", () => {
	it("rejects unknown types, a wrong context and missing required properties", () => {
		const schema = "https://schema.org";
		expect(validateJsonLd({ "@context": schema, "@type": "Organisation", name: "A" })).toContain(
			"unknown @type Organisation",
		);
		expect(validateJsonLd({ "@context": "https://example.org", "@type": "Person", name: "A" })).toContain(
			"@context must be https://schema.org",
		);
		expect(validateJsonLd({ "@context": schema, "@type": "LocalBusiness", name: "A" })).toContain(
			"LocalBusiness.address is required",
		);
		expect(validateJsonLd({ "@context": schema, "@type": "FAQPage", mainEntity: [] })).not.toEqual([]);
		expect(validateJsonLd(buildFaqPage([{ question: "Prix ?", answer: "45 000 FCFA." }]).json)).toEqual([]);
	});
});

describe("plan", () => {
	it("ranks by impact and effort, never before a dependency, and moves progress as items get done", () => {
		const plan = buildPlan(signals(), new Map());
		const horizonOf = (id: string) => plan.items.find((item) => item.id === id)?.horizon ?? 0;
		expect(horizonOf("entity-wikidata")).toBeGreaterThanOrEqual(horizonOf("entity-reference-facts"));
		expect(horizonOf("local-reviews")).toBeGreaterThanOrEqual(horizonOf("local-gbp"));
		expect(plan.thisWeek.length).toBeGreaterThan(0);
		expect(plan.thisWeek.every((item) => !item.blockedBy.length && item.evaluation.state === "triggered")).toBe(true);
		expect(plan.thisWeek[0]?.recommendation.impact).toBe("high");
		const done = buildPlan(signals(), new Map(plan.thisWeek.map((item) => [item.id, "done" as const])));
		expect(done.progress).toBeGreaterThan(plan.progress);
		expect(plan.items.find((item) => item.id === "tech-sitemap")?.status).toBe("ok");
	});
});

describe("site scan", () => {
	it("reads what answer engines look for", () => {
		const html = fixture.pricingHtml;
		const scan = analyzePage(html, "https://acme.example/tarifs");
		expect(scan).toMatchObject({
			kind: "pricing",
			title: "Tarifs",
			lang: "fr",
			jsonLdTypes: ["FAQPage"],
			hasDateModified: true,
			tables: 1,
			statistics: 1,
			quotations: 1,
			questionHeadings: 1,
			imagesWithoutAlt: 1,
			phones: ["+22507112233"],
			profileLinks: ["https://www.linkedin.com/company/acme"],
		});
		expect(scan.outboundLinks).toBeGreaterThan(1);
		expect(countStatistics("2024 était une bonne année")).toBe(0);
	});

	it("leaves out a deeply nested page in milliseconds and reads the others", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		const hostile = `<html><body>${"<div>".repeat(HOSTILE_LEVELS)}</body></html>`;
		const pages: Record<string, string> = {
			"https://acme.example/": hostile,
			"https://acme.example/tarifs": fixture.pricingHtml,
		};
		const start = performance.now();
		const site = await scanSite("https://acme.example", ["https://acme.example/tarifs"], [], async (url) =>
			pages[url] ? { status: OK, body: pages[url] } : null,
		);
		expect(performance.now() - start).toBeLessThan(FAST_MS);
		expect(site.pages.map((page) => page.url)).toEqual(["https://acme.example/tarifs"]);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("https://acme.example/"), expect.any(String));
		warn.mockRestore();
	});

	it("picks the home page, key pages and a few articles", () => {
		const picked = pickPages(
			"https://acme.example",
			[
				"https://acme.example/a-propos",
				"https://acme.example/blog/a",
				"https://acme.example/blog/b",
				"https://other.example/tarifs",
			],
			[],
		);
		expect(picked).toEqual([
			"https://acme.example/",
			"https://acme.example/a-propos",
			"https://acme.example/blog/a",
			"https://acme.example/blog/b",
		]);
	});
});

describe("helpers", () => {
	it("compare phones by their last digits and make clean slugs", () => {
		expect(samePhone("+225 07 11 22 33 44", "0711223344")).toBe(true);
		expect(samePhone("+225 07 11 22 33 44", "+225 01 99 88 77 66")).toBe(false);
		expect(slugify("À propos d’Acme !")).toBe("a-propos-d-acme");
	});

	it("find the brand on Wikidata only through its official website", async () => {
		const site = (value: string) => ({ claims: { P856: [{ mainsnak: { datavalue: { value } } }] } });
		const fake = (entities: Record<string, unknown>) => async (url: string) =>
			url.includes("wbsearchentities")
				? {
						search: [
							{ id: "Q1", label: "Acme" },
							{ id: "Q2", label: "Acme" },
						],
					}
				: { entities };
		const both = fake({ Q1: site("https://other.example"), Q2: site("https://www.acme.example/") });
		expect(await findWikidataItem("Acme", ["acme.example"], "fr", both)).toEqual({ id: "Q2", label: "Acme" });
		expect(await findWikidataItem("Acme", ["acme.example"], "fr", fake({ Q1: site("https://other.example") }))).toBe(
			false,
		);
		const offline = async () => {
			throw new Error("offline");
		};
		expect(await findWikidataItem("Acme", ["acme.example"], "fr", offline)).toBeNull();
	});

	it("measure the effect only after a week and with enough answers", () => {
		const { effect } = fixture;
		const doneAt = new Date(effect.doneAt);
		expect(effectOf(effect.before, effect.after, doneAt, new Date(effect.early)).state).toBe("too-early");
		expect(effectOf(effect.before, effect.after, doneAt, new Date(effect.later))).toMatchObject(effect.expected);
		expect(effectOf(effect.before, effect.thin, doneAt, new Date(effect.later)).state).toBe("no-data");
	});
});

/** Offsets of the ZIP records this reader needs (APPNOTE 4.3.7, 4.3.12, 4.3.16), kept in the fixture. */
const ZIP = { endSignature: Buffer.from("PK\u0005\u0006", "latin1"), ...fixture.zip };

/** Reads a ZIP back through its central directory. */
function unzip(buffer: Buffer): Map<string, string> {
	const end = buffer.lastIndexOf(ZIP.endSignature);
	const count = buffer.readUInt16LE(end + ZIP.endCount);
	const start = buffer.readUInt32LE(end + ZIP.endOffset);
	const read = Array.from({ length: count }).reduce<{ offset: number; files: [string, string][] }>(
		(state) => {
			const at = state.offset;
			const size = buffer.readUInt32LE(at + ZIP.centralSize);
			const nameLength = buffer.readUInt16LE(at + ZIP.centralNameLength);
			const local = buffer.readUInt32LE(at + ZIP.centralLocalOffset);
			const name = buffer.subarray(at + ZIP.centralHeader, at + ZIP.centralHeader + nameLength).toString("utf8");
			const dataStart = local + ZIP.localHeader + buffer.readUInt16LE(local + ZIP.localNameLength);
			const content = inflateRawSync(buffer.subarray(dataStart, dataStart + size)).toString("utf8");
			return { offset: at + ZIP.centralHeader + nameLength, files: [...state.files, [name, content]] };
		},
		{ offset: start, files: [] },
	);
	return new Map(read.files);
}

describe("export", () => {
	it("packs the guide, the plan, the checklist and every asset into a readable ZIP", () => {
		const input = signals();
		const plan = buildPlan(input, new Map());
		const assets = draftAssets(input, context).map((asset, index) => ({
			id: String(index),
			recommendationKey: asset.recommendationKey,
			kind: asset.kind,
			title: asset.title,
			target: asset.target,
			payload: asset.payload as Record<string, unknown>,
			notes: asset.notes.join("\n") || null,
			status: "proposed",
		}));
		const files = unzip(buildZip(kitArchive(plan, assets, "fr", "Acme Nettoyage")));
		expect(files.get("LISEZ-MOI.md")).toContain("Où le mettre");
		expect(files.get("LISEZ-MOI.md")).toContain("Shopify");
		expect(files.get("checklist.md")).toContain("- [ ]");
		expect(files.get("checklist.csv")?.split("\n")[0]).toContain("Horizon");
		expect([...files.keys()].some((name) => name.endsWith("/llms.txt"))).toBe(true);
		const organization = [...files.entries()].find(([name]) => name.includes("entity-organization-jsonld"));
		expect(organization?.[1]).toContain('"@type": "Organization"');
		expect(files.get("plan-30-60-90.md")).toContain("Jours 1 à 30");
	});

	it("refuses file names that would leave the folder the archive is unpacked in", () => {
		for (const name of ["../evil.sh", "/etc/cron.d/x", "a/../../b", "a\\b", ""]) {
			expect(() => buildZip([{ name, content: "x" }])).toThrow(UnsafeZipNameError);
		}
		expect(() => buildZip([{ name: "actifs/a/01-kit..v2.md", content: "x" }])).not.toThrow();
		const file = { mimeType: "text/plain", content: "x" };
		expect(kitPayloads.file.safeParse({ ...file, filename: "../../x.sh" }).success).toBe(false);
		expect(kitPayloads.file.safeParse({ ...file, filename: "press-kit.md" }).success).toBe(true);
	});

	it("tells advice from a change that can go on the site", () => {
		const url = "https://acme.example/services";
		expect(adviceOnly("page-update", { url, notes: "Ajouter une FAQ" })).toBe(true);
		expect(adviceOnly("page-update", { url, appendMarkdown: "## FAQ" })).toBe(false);
		expect(adviceOnly("meta", { url, title: " " })).toBe(true);
		expect(adviceOnly("llms-txt", { content: "x" })).toBe(false);
	});
});
