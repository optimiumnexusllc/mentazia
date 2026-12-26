import { runWithLocale } from "@workspace/i18n/server";
import { comparePeriods, type ModelStatRow, summarizePeriod } from "@workspace/lib/brand-summary/summary";
import { describe, expect, it } from "vitest";
import { type DigestBotAlert, describeAlert, formatPoints, weeklyDigestEmail } from "./digest-email";

const from = new Date("2026-11-16T00:00:00Z");
const to = new Date("2026-11-23T00:00:00Z");

function model(name: string, runs: number, mentioned: number): ModelStatRow {
	return {
		model: name,
		runs,
		mentioned,
		positive: 0,
		neutral: 0,
		negative: 0,
		mixed: 0,
		positionSum: 0,
		positionedRuns: 0,
	};
}

function comparison(brand: string, now: number, before: number) {
	const summary = (mentioned: number) =>
		summarizePeriod(
			{
				from,
				to,
				models: [model("chatgpt", 100, mentioned)],
				competitors: [{ name: "Globex <script>", runs: 20 }],
				competitorRuns: 20,
				domains: [],
				prompts: [{ promptId: "p", value: "meilleur CRM & co", runs: 10, mentioned: 1 }],
			},
			brand,
		);
	return comparePeriods(summary(now), summary(before));
}

const input = (brandName: string, now: number, before: number) => ({
	userName: "Awa",
	brands: [
		{
			brandName,
			url: "https://app.mentazia.com/app/org/acme/brand/acme",
			opportunitiesUrl: "https://app.mentazia.com/app/org/acme/brand/acme/opportunities",
			comparison: comparison(brandName, now, before),
		},
	],
	settingsUrl: "https://app.mentazia.com/app/org/acme/settings/notifications",
	unsubscribeUrl: "https://app.mentazia.com/unsubscribe?token=abc",
	oneClickUnsubscribeUrl: "https://app.mentazia.com/api/unsubscribe?token=abc",
});

describe("weeklyDigestEmail", () => {
	it("leads with a drop in French", () => {
		const email = runWithLocale("fr", () => weeklyDigestEmail(input("Acme", 30, 42)));
		expect(email.subject).toBe("⚠️ Acme : visibilité IA en baisse de 12 pts cette semaine");
		expect(email.html).toContain("30 %");
		expect(email.html).toContain("−12 pts");
		expect(email.html).toContain("Bonjour Awa,");
		expect(email.text).toContain("Se désabonner : https://app.mentazia.com/unsubscribe?token=abc");
		expect(email.headers?.["List-Unsubscribe"]).toBe("<https://app.mentazia.com/api/unsubscribe?token=abc>");
		expect(email.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
	});

	it("speaks English to English readers", () => {
		const email = runWithLocale("en", () => weeklyDigestEmail(input("Acme", 50, 40)));
		expect(email.subject).toBe("📈 Acme: AI visibility up 10 pts this week");
		expect(email.html).toContain("50%");
		expect(email.html).toContain("Open dashboard");
		expect(email.html).not.toContain("Ouvrir");
	});

	it("uses a neutral subject when nothing moved", () => {
		const email = runWithLocale("fr", () => weeklyDigestEmail(input("Acme", 40, 40)));
		expect(email.subject).toBe("Votre bilan IA de la semaine : Acme");
	});

	it("escapes user-controlled names", () => {
		const email = runWithLocale("fr", () => weeklyDigestEmail(input("<b>Acme</b>", 30, 42)));
		expect(email.html).not.toContain("<b>Acme</b>");
		expect(email.html).toContain("&lt;b&gt;Acme&lt;/b&gt;");
		expect(email.html).not.toContain("<script>");
		expect(email.html).toContain("meilleur CRM &amp; co");
	});

	it("flags the wrong facts AI started giving, escaped, with a link to fix them", () => {
		const base = input("Acme", 40, 40);
		const accuracy = {
			url: "https://app.mentazia.com/app/org/acme/brand/acme/accuracy",
			newErrors: [
				{ factLabel: "Téléphone", stated: "+225 01 <b>02</b>", expected: "+225 27 20 00 00" },
				{ factLabel: "Siège", stated: "Dakar", expected: "Abidjan" },
			],
		};
		const email = runWithLocale("fr", () => weeklyDigestEmail({ ...base, brands: [{ ...base.brands[0], accuracy }] }));
		expect(email.subject).toBe("⚠️ Acme : 2 information(s) fausse(s) donnée(s) par les IA cette semaine");
		expect(email.html).toContain("Nouvelles informations fausses sur Acme");
		expect(email.html).toContain("Siège : les IA disent « Dakar », la bonne valeur est « Abidjan ».");
		expect(email.html).not.toContain("<b>02</b>");
		expect(email.html).toContain(accuracy.url);
		expect(email.text).toContain("• Téléphone : les IA disent");
	});

	it("lists the AI crawler alerts of the week in both languages, with a link to the AI traffic page", () => {
		const base = input("Acme", 40, 40);
		const aiBots = {
			url: "https://app.mentazia.com/app/org/acme/brand/acme/ai-traffic",
			alerts: <DigestBotAlert[]>[
				{ kind: "answer-blocked", subject: "oai-searchbot", details: { source: "firewall", blocked: 8, hits: 10 } },
				{ kind: "new-source", subject: "claude", details: { visits: 3 } },
			],
		};
		const brands = [{ ...base.brands[0], aiBots }];
		const fr = runWithLocale("fr", () => weeklyDigestEmail({ ...base, brands }));
		expect(fr.html).toContain("Votre pare-feu refoule OAI-SearchBot (8 refus sur 10 demandes).");
		expect(fr.text).toContain("• Nouvelle source de visites : Claude (3 visite(s)).");
		expect(fr.html).toContain(aiBots.url);
		const en = runWithLocale("en", () => weeklyDigestEmail({ ...base, brands }));
		expect(en.html).toContain("Your firewall turns OAI-SearchBot away (8 refusals out of 10 requests).");
	});

	it("says nothing about accuracy when no new error was found", () => {
		const base = input("Acme", 40, 40);
		const accuracy = { url: "https://app.mentazia.com/x", newErrors: [] };
		const email = runWithLocale("fr", () => weeklyDigestEmail({ ...base, brands: [{ ...base.brands[0], accuracy }] }));
		expect(email.subject).toBe("Votre bilan IA de la semaine : Acme");
		expect(email.html).not.toContain("informations fausses");
	});
});

describe("formatting", () => {
	it("formats point moves per locale", () => {
		expect(runWithLocale("fr", () => formatPoints(-4.5))).toBe("−4,5 pts");
		expect(runWithLocale("en", () => formatPoints(1))).toBe("+1 pt");
		expect(runWithLocale("fr", () => formatPoints(0))).toBe("stable");
		expect(runWithLocale("en", () => formatPoints(null))).toBe("new");
	});

	it("describes every alert kind", () => {
		const fr = (kind: Parameters<typeof describeAlert>[0]) => runWithLocale("fr", () => describeAlert(kind, "Acme"));
		expect(fr({ kind: "model-drop", subject: "chatgpt", delta: -15 })).toBe("Recul sur ChatGPT : −15 pts.");
		expect(fr({ kind: "overtaken", subject: "Globex", delta: 5 })).toBe(
			"Globex est désormais cité plus souvent que Acme.",
		);
		expect(fr({ kind: "negative-rise", delta: 12 })).toBe("Les mentions négatives de Acme ont augmenté de 12 pts.");
	});
});
