import { describe, expect, it } from "vitest";
import { buildCheckPrompt, checkerReplySchema, claimsFromReply, type ReferenceFact, stubFactChecker } from "./checker";
import { planChecks } from "./verify";

const facts: ReferenceFact[] = [
	{ id: "fact-phone", category: "phone", label: "Téléphone", value: "+225 27 20 00 00 00" },
	{ id: "fact-price", category: "price", label: "Prix de l'offre Pro", value: "25 000 FCFA par mois" },
];

const answer =
	"Acme est une agence basée à Abidjan. Son téléphone est le +225 01 02 03 04 05. L'offre Pro coûte 25 000 FCFA par mois.";

describe("reading the checker's reply", () => {
	it("keeps a confident contradiction quoted from the answer, with the expected value", () => {
		const reply = checkerReplySchema.parse({
			claims: [
				{
					excerpt: "Son téléphone est le +225 01 02 03 04 05.",
					fact: "F1",
					verdict: "contradicted",
					stated: "+225 01 02 03 04 05",
					confidence: "high",
				},
			],
		});
		expect(claimsFromReply(reply, facts, answer)).toEqual([
			{
				excerpt: "Son téléphone est le +225 01 02 03 04 05.",
				factId: "fact-phone",
				factLabel: "Téléphone",
				verdict: "contradicted",
				stated: "+225 01 02 03 04 05",
				expected: "+225 27 20 00 00 00",
			},
		]);
	});

	it("never files a contradiction it is unsure of, cannot quote, or cannot tie to a fact", () => {
		const claim = {
			excerpt: "Son téléphone est le +225 01 02 03 04 05.",
			fact: "F1",
			verdict: "contradicted" as const,
			stated: "+225 01 02 03 04 05",
			confidence: "high" as const,
		};
		const verdicts = claimsFromReply(
			{
				claims: [
					{ ...claim, confidence: "medium" },
					{ ...claim, excerpt: "Le téléphone est le 0000.", stated: "0000" },
					{ ...claim, fact: "F9", stated: "x" },
					{ ...claim, fact: "", stated: "y" },
				],
			},
			facts,
			answer,
		).map((item) => item.verdict);
		expect(verdicts).toEqual(["unverifiable", "unverifiable", "unverifiable", "unverifiable"]);
	});

	it("tolerates reflowed whitespace and case in a quote, and drops repeats and empty excerpts", () => {
		const claim = {
			excerpt: "son téléphone   est le +225 01 02 03 04 05.",
			fact: "f1",
			verdict: "contradicted" as const,
			stated: "+225 01 02 03 04 05",
			confidence: "high" as const,
		};
		const claims = claimsFromReply(
			{ claims: [claim, { ...claim, stated: "+2250102030405" }, { ...claim, excerpt: " " }] },
			facts,
			answer,
		);
		expect(claims).toHaveLength(1);
		expect(claims[0].verdict).toBe("contradicted");
	});

	it("rejects a reply that does not follow the schema", () => {
		expect(() => checkerReplySchema.parse({ claims: [{ excerpt: "x", verdict: "wrong" }] })).toThrow();
	});

	it("gives the model the facts by short reference and the answer", () => {
		const prompt = buildCheckPrompt({ brandName: "Acme", question: "Qui est Acme ?", answer, facts });
		expect(prompt).toContain("F1 [phone number] Téléphone: +225 27 20 00 00 00");
		expect(prompt).toContain("F2 [public price]");
		expect(prompt).toContain(answer);
	});
});

describe("the stub checker", () => {
	it("agrees with a sentence holding the value and contradicts one that does not", async () => {
		const { claims } = await stubFactChecker.check({ brandName: "Acme", question: "q", answer, facts });
		expect(claims.map((claim) => [claim.factId, claim.verdict])).toEqual([["fact-phone", "contradicted"]]);
		const supported = await stubFactChecker.check({
			brandName: "Acme",
			question: "q",
			answer: "Le prix de l'offre Pro est de 25 000 FCFA par mois.",
			facts,
		});
		expect(supported.claims.map((claim) => claim.verdict)).toEqual(["supported"]);
	});
});

describe("the cost guard", () => {
	const now = new Date("2026-12-10T12:00:00Z");
	const run = (id: string, overrides = {}) => ({
		id,
		createdAt: new Date("2026-12-10T08:00:00Z"),
		brandMentioned: true,
		hasText: true,
		alreadyChecked: false,
		...overrides,
	});

	it("checks nothing while the fact sheet is empty", () => {
		const plan = planChecks([run("a")], { factCount: 0, checkedToday: 0, now });
		expect(plan.check).toEqual([]);
		expect(plan.skipped).toEqual({ a: "no-facts" });
	});

	it("checks each answer once, only when it names the brand, has text and is recent", () => {
		const plan = planChecks(
			[
				run("ok"),
				run("done", { alreadyChecked: true }),
				run("absent", { brandMentioned: false }),
				run("empty", { hasText: false }),
				run("old", { createdAt: new Date("2026-11-01T00:00:00Z") }),
			],
			{ factCount: 3, checkedToday: 0, now },
		);
		expect(plan.check).toEqual(["ok"]);
		expect(plan.skipped).toEqual({
			done: "already-checked",
			absent: "not-mentioned",
			empty: "no-text",
			old: "too-old",
		});
	});

	it("stops at the brand's daily limit, oldest answers first", () => {
		const plan = planChecks(
			[
				run("late", { createdAt: new Date("2026-12-10T10:00:00Z") }),
				run("early"),
				run("mid", { createdAt: new Date("2026-12-10T09:00:00Z") }),
			],
			{ factCount: 3, checkedToday: 8, now, limit: 10 },
		);
		expect(plan.check).toEqual(["early", "mid"]);
		expect(plan.skipped).toEqual({ late: "daily-limit" });
	});
});
