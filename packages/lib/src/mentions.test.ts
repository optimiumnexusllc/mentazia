import { describe, expect, it } from "vitest";
import type { Brand, Competitor } from "./db/schema";
import { type MentionConfig, mentionConfigFrom, mentionsStamp, normalizeDomain, wholeWordPattern } from "./mentions";

describe("wholeWordPattern", () => {
	const names = (term: string, text: string) => wholeWordPattern(term).test(text);

	it("matches a term only as a whole word", () => {
		expect(names("ace", "place")).toBe(false);
		expect(names("Elmo", "Elmos")).toBe(false);
		expect(names("Nike", "Nike's best")).toBe(true);
	});

	it("matches in text written without spaces between words, or with particles attached", () => {
		expect(names("Elmo", "Elmo是开源的")).toBe(true);
		expect(names("Elmo", "Elmoは無料です")).toBe(true);
		expect(names("Elmo", "Elmo는 무료입니다")).toBe(true);
	});

	const nfd = (text: string) => text.normalize("NFD");

	it("ignores accents in both directions, whether the text is composed or decomposed", () => {
		expect(names("Société Générale", "Je recommande Société Générale.")).toBe(true);
		expect(names("Societe Generale", "Je recommande Société Générale.")).toBe(true);
		expect(names("Société Générale", "Societe Generale is a French bank")).toBe(true);
		expect(names("Ecobank", "Écobank propose un compte")).toBe(true);
		expect(names("Café Touba", nfd("Le Café Touba de Dakar"))).toBe(true);
		expect(names(nfd("Café Touba"), "Le Café Touba de Dakar")).toBe(true);
		expect(names("Cafe", nfd("un café noir"))).toBe(true);
		expect(names("Côte d'Ivoire", "en COTE D'IVOIRE")).toBe(true);
	});

	it("does not take a longer word ending in an accented letter for the term", () => {
		expect(names("Cafe", "des cafés")).toBe(false);
		expect(names("Cafe", nfd("des cafés"))).toBe(false);
		expect(names("Café", "la caféine")).toBe(false);
		expect(names("Orange", "Orangina")).toBe(false);
		expect(names("Free", "Freebox")).toBe(false);
		expect(names("BIM", "bimestriel")).toBe(false);
		expect(names("Wave", "un nouveau Wave arrive")).toBe(true);
	});

	it("treats straight and typographic apostrophes alike", () => {
		expect(names("L'Oréal", "L’Oréal est leader")).toBe(true);
		expect(names("L’Oréal", "L'Oreal est leader")).toBe(true);
		expect(names("Côte d'Ivoire", "la Côte d’Ivoire")).toBe(true);
		expect(names("L'Oréal", "LOréal")).toBe(false);
	});

	it("treats any run of spaces, non-breaking ones included, as one space", () => {
		expect(names("MTN MoMo", "MTN  MoMo")).toBe(true);
		expect(names("MTN MoMo", "MTN\u00a0MoMo")).toBe(true);
		expect(names("MTN MoMo", "MTN\u202fMoMo")).toBe(true);
		expect(names("MTN MoMo", "MTNMoMo")).toBe(false);
	});

	it("matches a hyphenated name whatever the hyphen, but not a different word", () => {
		expect(names("Coca-Cola", "Coca\u2011Cola")).toBe(true);
		expect(names("Coca-Cola", "le Coca-Cola")).toBe(true);
		expect(names("Coca-Cola", "Coca-Colas")).toBe(false);
		expect(names("Sanofi-Aventis", "SANOFI-AVENTIS")).toBe(true);
	});

	it("keeps letters that are not accented Latin ones distinct", () => {
		expect(names("Ελλάδα", nfd("στην Ελλάδα"))).toBe(true);
		expect(names("Ελλάδα", "στην Ελλαδα")).toBe(false);
		expect(names("Йота", "Иота")).toBe(false);
		expect(names("Øresund", "Oresund")).toBe(false);
	});

	it("reports matches at their place in the original text", () => {
		const text = `${nfd("Café")} et Société  Générale`;
		const found = [...text.matchAll(wholeWordPattern("Societe Generale"))];
		expect(found.map((match) => match.index)).toEqual([text.indexOf("Soci")]);
		expect(found[0][0]).toBe("Société  Générale");
	});
});

describe("normalizeDomain", () => {
	it("reduces a URL to a bare comparable host", () => {
		expect(normalizeDomain("https://www.Acme.com/pricing?ref=x")).toBe("acme.com");
	});

	it("accepts a bare domain", () => {
		expect(normalizeDomain("www.acme.com")).toBe("acme.com");
	});

	it("falls back to the raw value rather than throwing on unparseable input", () => {
		expect(normalizeDomain("not a domain")).toBe("not a domain");
	});
});

describe("mentionsStamp", () => {
	const config: MentionConfig = {
		brand: { name: "Acme", aliases: ["Acme Corp"], domains: ["https://acme.com", "acme.io", "acme.dev"] },
		competitors: [
			{ name: "Globex", aliases: ["Globex Inc"], domains: ["globex.com"] },
			{ name: "Initech", aliases: [], domains: ["initech.com"] },
		],
	};

	const J = "0.3.0";

	it("changes with the judge", () => {
		expect(mentionsStamp(config, "0.4.0")).not.toBe(mentionsStamp(config, J));
	});

	it("changes when the brand gains an alias", () => {
		const withAlias = { ...config, brand: { ...config.brand, aliases: [...config.brand.aliases, "Acme Software"] } };
		expect(mentionsStamp(withAlias, J)).not.toBe(mentionsStamp(config, J));
	});

	it("changes when a competitor's domain changes", () => {
		const moved = {
			...config,
			competitors: [{ ...config.competitors[0], domains: ["globex.io"] }, config.competitors[1]],
		};
		expect(mentionsStamp(moved, J)).not.toBe(mentionsStamp(config, J));
	});

	it("changes when a term is only recased, since the model reads names as written", () => {
		const recased = {
			...config,
			brand: { ...config.brand, aliases: config.brand.aliases.map((a) => a.toLowerCase()) },
		};
		expect(mentionsStamp(recased, J)).not.toBe(mentionsStamp(config, J));
	});

	it("survives reordering competitors, so a bulk save does not restamp history", () => {
		const reordered = { ...config, competitors: [...config.competitors].reverse() };
		expect(mentionsStamp(reordered, J)).toBe(mentionsStamp(config, J));
	});

	it.each(["GLOBEX", "Globex "])(
		"changes when a competitor is renamed to %j, since runs and rollups store the name verbatim",
		(name) => {
			const renamed = { ...config, competitors: [{ ...config.competitors[0], name }, config.competitors[1]] };
			expect(mentionsStamp(renamed, J)).not.toBe(mentionsStamp(config, J));
		},
	);
});

describe("mentionConfigFrom", () => {
	it("reads a brand and its competitors, tolerating absent arrays", () => {
		const brand = {
			name: "Acme",
			website: "https://acme.com",
			aliases: null,
			additionalDomains: null,
		} as unknown as Brand;
		const competitors = [{ name: "Globex", aliases: null, domains: null }] as unknown as Competitor[];

		expect(mentionConfigFrom(brand, competitors)).toEqual({
			brand: { name: "Acme", aliases: [], domains: ["https://acme.com"] },
			competitors: [{ name: "Globex", aliases: [], domains: [] }],
		});
	});
});
