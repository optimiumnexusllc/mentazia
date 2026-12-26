import { runWithLocale } from "@workspace/i18n/server";
import { comparePeriods, summarizePeriod } from "@workspace/lib/brand-summary/summary";
import { describe, expect, it } from "vitest";
import { clientReportEmail } from "./client-report-email";
import { senderWithName } from "./email";

const from = new Date("2026-11-01T00:00:00Z");
const to = new Date("2026-12-01T00:00:00Z");

function comparison(mentioned: number) {
	return comparePeriods(
		summarizePeriod(
			{
				from,
				to,
				models: [
					{
						model: "chatgpt",
						runs: 100,
						mentioned,
						positive: 0,
						neutral: 0,
						negative: 0,
						mixed: 0,
						positionSum: 0,
						positionedRuns: 0,
					},
				],
				competitors: [{ name: "Rival", runs: 20 }],
				competitorRuns: 20,
				domains: [],
				prompts: [],
			},
			"Acme <b>",
		),
		summarizePeriod({ from, to, models: [], competitors: [], competitorRuns: 0, domains: [], prompts: [] }, "Acme <b>"),
	);
}

const base = {
	brandName: "Acme <b>",
	days: 30,
	comparison: comparison(40),
	agencyName: "Agence Lumière",
	color: "#0f766e",
	contactEmail: "contact@agence.example",
	poweredBy: false,
	dashboardUrl: "https://app.example/partage/mzd_x",
	unsubscribeUrl: "https://app.example/unsubscribe?token=t",
	oneClickUnsubscribeUrl: "https://app.example/api/unsubscribe?token=t",
	attachment: { filename: "acme-rapport-ia-2026-12-01.pdf", bytes: new Uint8Array([37, 80, 68, 70]) },
};

describe("clientReportEmail", () => {
	it("attaches the PDF, links the dashboard and lets the recipient leave", () => {
		const email = runWithLocale("fr", () => clientReportEmail(base));
		expect(email.attachments).toEqual([
			{
				filename: "acme-rapport-ia-2026-12-01.pdf",
				content: Buffer.from([37, 80, 68, 70]),
				contentType: "application/pdf",
			},
		]);
		expect(email.html).toContain("https://app.example/partage/mzd_x");
		expect(email.text).toContain("https://app.example/unsubscribe?token=t");
		expect(email.headers?.["List-Unsubscribe"]).toBe("<https://app.example/api/unsubscribe?token=t>");
		expect(email.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
	});

	it("speaks in the agency's name and escapes every name", () => {
		const email = runWithLocale("fr", () => clientReportEmail(base));
		expect(email.fromName).toBe("Agence Lumière");
		expect(email.replyTo).toBe("contact@agence.example");
		expect(email.html).toContain("Acme &lt;b&gt;");
		expect(email.html).not.toContain("<b>");
		expect(email.html).toContain("#0f766e");
		expect(email.html).not.toContain("Mentazia");
		expect(email.html).toContain("40\u00a0%");
	});

	it("falls back to Mentazia's identity and language of the report", () => {
		const email = runWithLocale("en", () =>
			clientReportEmail({ ...base, agencyName: "", color: "red;background:url(x)", poweredBy: true, test: true }),
		);
		expect(email.fromName).toBeUndefined();
		expect(email.subject.startsWith("[Test] ")).toBe(true);
		expect(email.subject).toContain("AI visibility report");
		expect(email.html).toContain("#4338ca");
		expect(email.html).not.toContain("url(x)");
	});
});

describe("senderWithName", () => {
	it("puts a display name in front of the configured address", () => {
		expect(senderWithName("rapports@mail.example", "Agence Lumière")).toBe('"Agence Lumière" <rapports@mail.example>');
		expect(senderWithName("Mentazia <rapports@mail.example>", 'Evil"<x>')).toBe('"Evilx" <rapports@mail.example>');
		expect(senderWithName("rapports@mail.example", undefined)).toBe("rapports@mail.example");
	});
});
