import { describe, expect, it } from "vitest";
import {
	canMoveDeliverable,
	canMoveRequest,
	deliverableProgress,
	nextDeliverableStatuses,
	publishedUrlProblem,
	type SuggestionInput,
	suggestDeliverables,
} from "./workflow";

describe("deliverable workflow", () => {
	it("never lets the team publish without the customer's approval", () => {
		expect(canMoveDeliverable("team", "in_progress", "published")).toBe(false);
		expect(canMoveDeliverable("team", "client_review", "published")).toBe(false);
		expect(canMoveDeliverable("team", "client_review", "approved")).toBe(false);
		expect(canMoveDeliverable("team", "approved", "published")).toBe(true);
	});

	it("lets the customer only approve or ask for changes, and only when asked", () => {
		expect(canMoveDeliverable("client", "client_review", "approved")).toBe(true);
		expect(canMoveDeliverable("client", "client_review", "changes_requested")).toBe(true);
		expect(canMoveDeliverable("client", "in_progress", "approved")).toBe(false);
		expect(canMoveDeliverable("client", "approved", "published")).toBe(false);
		expect(canMoveDeliverable("client", "client_review", "cancelled")).toBe(false);
	});

	it("keeps published work final", () => {
		expect(nextDeliverableStatuses("team", "published")).toEqual([]);
		expect(canMoveDeliverable("team", "published", "cancelled")).toBe(false);
	});

	it("rejects unknown statuses", () => {
		expect(canMoveDeliverable("team", "planned", "done")).toBe(false);
		expect(nextDeliverableStatuses("team", "nope")).toEqual([]);
	});

	it("follows the mission lifecycle", () => {
		expect(canMoveRequest("new", "proposal")).toBe(true);
		expect(canMoveRequest("proposal", "active")).toBe(true);
		expect(canMoveRequest("active", "new")).toBe(false);
		expect(canMoveRequest("completed", "active")).toBe(true);
	});

	it("needs a web address to publish", () => {
		expect(publishedUrlProblem("https://www.abidjan.net/article")).toBeNull();
		expect(publishedUrlProblem("javascript:alert(1)")).toBe("protocol");
		expect(publishedUrlProblem("pas une url")).toBe("invalid");
	});

	it("measures progress without cancelled work", () => {
		expect(deliverableProgress(["published", "client_review", "cancelled", "planned"])).toEqual({
			total: 3,
			published: 1,
			awaitingClient: 1,
			percent: 33,
		});
		expect(deliverableProgress([]).percent).toBe(0);
	});
});

describe("suggested deliverables", () => {
	const input: SuggestionInput = {
		failingChecks: ["llms-txt", "structured-data"],
		ownDomains: ["banqueatlantique.net"],
		opportunities: [
			{
				category: "creation",
				title: "Page « Ouvrir un compte entreprise »",
				why: "Les IA citent Ecobank pour cette question.",
				relatedPrompts: [{ text: "Quelle banque pour un compte entreprise à Abidjan ?" }],
				yourCitations: [{ url: "https://lemonde.fr/a", domain: "lemonde.fr" }],
				competitorCitations: [
					{ url: "https://www.abidjan.net/banques", domain: "www.abidjan.net", title: "Les banques" },
					{ url: "https://www.goafricaonline.com/ci", domain: "goafricaonline.com", title: null },
					{ url: "https://lemonde.fr/b", domain: "lemonde.fr", title: null },
					{ url: "https://www.banqueatlantique.net/x", domain: "www.banqueatlantique.net", title: null },
				],
			},
			{
				category: "social",
				title: "Répondre sur Reddit",
				why: "Discussions actives.",
				relatedPrompts: [],
				yourCitations: [],
				competitorCitations: [{ url: "https://reddit.com/r/x", domain: "reddit.com", title: null }],
			},
		],
		citedDomains: [
			{ domain: "goafricaonline.com", count: 12 },
			{ domain: "fr.wikipedia.org", count: 9 },
			{ domain: "banqueatlantique.net", count: 30 },
		],
	};
	const suggestions = suggestDeliverables(input, "fr");

	it("starts with the technical fixes from the audit", () => {
		expect(suggestions[0]).toMatchObject({ kind: "technical" });
		expect(suggestions[0]?.brief).toContain("llms-txt");
	});

	it("turns content gaps into pages aimed at the question", () => {
		expect(suggestions).toContainEqual(
			expect.objectContaining({ kind: "page", target: "Quelle banque pour un compte entreprise à Abidjan ?" }),
		);
	});

	it("turns sites citing competitors into press, listings or social work", () => {
		expect(suggestions).toContainEqual(
			expect.objectContaining({ kind: "press", target: "abidjan.net", title: "Être présent sur abidjan.net" }),
		);
		expect(suggestions).toContainEqual(expect.objectContaining({ kind: "listing", target: "goafricaonline.com" }));
		expect(suggestions).toContainEqual(expect.objectContaining({ kind: "social", title: "Répondre sur Reddit" }));
	});

	it("skips sites already citing the brand and the brand's own site, without duplicates", () => {
		const targets = suggestions.map((item) => item.target);
		expect(targets).not.toContain("lemonde.fr");
		expect(targets.some((target) => target.includes("banqueatlantique"))).toBe(false);
		expect(targets.filter((target) => target === "goafricaonline.com")).toHaveLength(1);
		expect(targets).toContain("fr.wikipedia.org");
	});

	it("puts pages missing from the indexes first", () => {
		const pages = Array.from({ length: 7 }, (_, i) => `https://banqueatlantique.net/p${i}`);
		const first = suggestDeliverables({ ...input, unindexedPages: pages }, "fr")[0];
		expect(first).toMatchObject({ kind: "technical", title: "Faire indexer 7 page(s) clé(s)" });
		expect(first?.brief).toContain("et 2 autre(s)");
	});

	it("proposes the pages AI cites without the brand, then links to win", () => {
		const out = suggestDeliverables(
			{
				...input,
				citedPagesWithoutBrand: [
					{
						url: "https://news.abidjan.net/x",
						domain: "news.abidjan.net",
						title: null,
						citations: 9,
						competitors: ["Ecobank"],
					},
				],
				citedMentionsWithoutLink: [{ url: "https://annuaire-ci.com/b", domain: "annuaire-ci.com", citations: 3 }],
				linkGap: [{ domain: "www.guide-pme.ci", competitors: ["Ecobank", "SGCI"] }],
			},
			"fr",
		);
		const cited = out.find((item) => item.target === "news.abidjan.net");
		expect(cited).toMatchObject({ kind: "press", title: "Être présent sur news.abidjan.net" });
		expect(cited?.brief).toContain("nomme Ecobank mais pas vous");
		expect(out.indexOf(cited as (typeof out)[number])).toBeLessThan(3);
		expect(out.some((item) => item.title === "Obtenir un lien depuis annuaire-ci.com")).toBe(true);
	});

	it("does not repeat a network the social action already covers", () => {
		expect(suggestions.filter((item) => item.kind === "social")).toHaveLength(1);
	});

	it("writes in English too and stays short", () => {
		expect(suggestDeliverables(input, "en")[0]?.title).toBe("Make the site readable by search engines and AI");
		const many = {
			...input,
			citedDomains: Array.from({ length: 40 }, (_, i) => ({ domain: `site${i}.com`, count: 1 })),
		};
		expect(suggestDeliverables(many, "fr").length).toBe(12);
	});
});

describe("corrections of wrong facts", () => {
	const empty: SuggestionInput = {
		opportunities: [],
		citedDomains: [],
		ownDomains: ["acme.ci"],
		failingChecks: ["llms-txt"],
	};
	const phone = {
		factLabel: "Téléphone",
		stated: "+225 01 02 03 04",
		expected: "+225 27 20 00 00",
		occurrences: 5,
		sources: [
			{ domain: "www.annuaire.example", count: 4 },
			{ domain: "blog.example", count: 1 },
		],
	};

	it("proposes a correction aimed at the site the wrong answers cite most, right after the technical fixes", () => {
		const suggestions = suggestDeliverables({ ...empty, accuracyErrors: [phone] }, "fr");
		expect(suggestions[0]?.kind).toBe("technical");
		expect(suggestions[1]).toMatchObject({
			kind: "correction",
			target: "annuaire.example",
			title: "Faire corriger « Téléphone » sur annuaire.example",
		});
		expect(suggestions[1]?.brief).toContain("« +225 01 02 03 04 » au lieu de « +225 27 20 00 00 »");
	});

	it("groups the errors one site spreads, and sends the brand's own site to a page update", () => {
		const hours = { ...phone, factLabel: "Horaires", stated: "9h-17h", expected: "8h-18h" };
		const own = { ...phone, factLabel: "Prix", sources: [{ domain: "acme.ci", count: 3 }] };
		const suggestions = suggestDeliverables({ ...empty, failingChecks: [], accuracyErrors: [phone, hours, own] }, "en");
		expect(suggestions).toEqual([
			expect.objectContaining({
				kind: "correction",
				target: "annuaire.example",
				title: "Get 2 facts corrected on annuaire.example",
			}),
			expect.objectContaining({ kind: "page-update", target: "acme.ci", title: "Fix “Prix” on your site" }),
		]);
	});

	it("asks to publish the right value when the wrong answers cite nothing", () => {
		const suggestions = suggestDeliverables(
			{ ...empty, failingChecks: [], accuracyErrors: [{ ...phone, sources: [] }] },
			"fr",
		);
		expect(suggestions).toEqual([
			expect.objectContaining({ kind: "correction", target: "", title: "Rétablir « Téléphone » auprès des IA" }),
		]);
	});
});
