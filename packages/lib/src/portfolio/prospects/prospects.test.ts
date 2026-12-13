import { describe, expect, it } from "vitest";
import type { ModelConfig } from "../../providers";
import { pickTargets } from "./run";
import { cleanProspectInput, isProspectToken, ProspectError } from "./service";
import { summarizeProspect } from "./summary";

const target = (model: string, provider = "stub"): ModelConfig =>
	({ model, provider, webSearch: false }) as ModelConfig;

describe("summarizeProspect", () => {
	it("measures visibility, share of voice, engines, questions and cited domains", () => {
		const summary = summarizeProspect({ name: "Acme", competitors: [{ name: "Beta", domain: "beta.ci" }] }, [
			{
				prompt: "q1",
				model: "chatgpt",
				brandMentioned: true,
				competitorsMentioned: ["Beta"],
				citedDomains: ["a.ci", "a.ci"],
			},
			{ prompt: "q1", model: "gemini", brandMentioned: false, competitorsMentioned: ["Beta"], citedDomains: ["b.ci"] },
			{ prompt: "q2", model: "chatgpt", brandMentioned: false, competitorsMentioned: [], citedDomains: ["a.ci"] },
			{ prompt: "q2", model: "gemini", brandMentioned: false, competitorsMentioned: [], citedDomains: [] },
		]);
		expect(summary.answers).toBe(4);
		expect(summary.visibility).toBe(0.25);
		expect(summary.shareOfVoice).toEqual([
			{ name: "Beta", mentions: 2, share: 2 / 3, isProspect: false },
			{ name: "Acme", mentions: 1, share: 1 / 3, isProspect: true },
		]);
		expect(summary.models).toEqual([
			{ model: "chatgpt", answers: 2, visibility: 0.5 },
			{ model: "gemini", answers: 2, visibility: 0 },
		]);
		expect(summary.prompts[0]).toEqual({ prompt: "q1", answers: 2, mentioned: 1, competitors: ["Beta"] });
		expect(summary.topDomains).toEqual([
			{ domain: "a.ci", citations: 2 },
			{ domain: "b.ci", citations: 1 },
		]);
	});

	it("has no visibility without answers", () => {
		expect(summarizeProspect({ name: "Acme", competitors: [] }, []).visibility).toBeNull();
	});
});

describe("pickTargets", () => {
	it("keeps the plan's engines, one target each, four at most", () => {
		const targets = ["chatgpt", "chatgpt", "gemini", "claude", "mistral", "qwen", "grok"].map((model) => target(model));
		expect(pickTargets(targets, null).map((t) => t.model)).toEqual(["chatgpt", "gemini", "claude", "mistral"]);
		expect(pickTargets(targets, ["chatgpt"]).map((t) => t.model)).toEqual(["chatgpt"]);
		expect(pickTargets(targets, [])).toEqual([]);
	});
});

describe("cleanProspectInput", () => {
	it("normalizes the site, competitors' domains and the market", () => {
		const clean = cleanProspectInput({
			name: "  Acme ",
			website: "acme.ci/about",
			country: "CI",
			competitors: [
				{ name: "Beta", domain: "https://www.beta.ci/x" },
				{ name: "", domain: "" },
			],
			prompts: ["q", " q ", ""],
		});
		expect(clean).toMatchObject({
			name: "Acme",
			website: "https://acme.ci",
			country: "CI",
			language: "fr",
			competitors: [{ name: "Beta", domain: "beta.ci" }],
			prompts: ["q"],
		});
	});

	it("refuses too many questions, a nameless competitor or a bad site", () => {
		const base = { name: "Acme", website: "https://acme.ci" };
		const code = (fn: () => unknown) => {
			try {
				fn();
			} catch (error) {
				return error instanceof ProspectError ? error.code : "other";
			}
			return null;
		};
		expect(code(() => cleanProspectInput({ ...base, prompts: Array.from({ length: 11 }, (_, i) => `q${i}`) }))).toBe(
			"prompts",
		);
		expect(code(() => cleanProspectInput({ ...base, competitors: [{ name: "", domain: "beta.ci" }] }))).toBe(
			"competitors",
		);
		expect(code(() => cleanProspectInput({ ...base, website: "not a site" }))).toBe("website");
	});
});

describe("isProspectToken", () => {
	it("accepts only pitch tokens", () => {
		expect(isProspectToken(`mzp_${"a".repeat(43)}`)).toBe(true);
		expect(isProspectToken(`mzd_${"a".repeat(43)}`)).toBe(false);
		expect(isProspectToken("mzp_short")).toBe(false);
	});
});
