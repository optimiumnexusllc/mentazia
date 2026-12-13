import { runWithLocale } from "@workspace/i18n/server";
import type { RevenueView } from "@workspace/lib/revenue/view";
import { describe, expect, it } from "vitest";
import { revenueReportEmail } from "./revenue-report";

const empty = { orders: 0, revenue: { amount: 0, unconverted: {} }, aov: null };
const view = {
	currency: "XOF",
	current: { lastClick: { ...empty, orders: 3, revenue: { amount: 150_000, unconverted: { MAD: 900 } } } },
	funnel: [],
	roi: { current: null },
} as unknown as RevenueView;

function email(brandName: string) {
	return runWithLocale("fr", () =>
		revenueReportEmail({
			brandName,
			month: "2026-11",
			view,
			locale: "fr",
			agencyName: "",
			color: "#123456",
			poweredBy: true,
			unsubscribeUrl: "https://app.example/unsubscribe?token=t",
			oneClickUnsubscribeUrl: "https://app.example/api/unsubscribe?token=t",
			attachment: { filename: "r.pdf", bytes: new Uint8Array([1]) },
		}),
	);
}

describe("monthly AI revenue e-mail", () => {
	it("escapes the brand's name and keeps unconverted amounts apart", () => {
		const content = email("<b>Lumière</b>");
		expect(content.html).not.toContain("<b>Lumière</b>");
		expect(content.html).toContain("&lt;b&gt;");
		expect(content.text).toContain("+ 900");
		expect(content.text).toContain("MAD");
	});

	it("carries one-click unsubscribe and the PDF", () => {
		const content = email("Acme");
		expect(content.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
		expect(content.attachments?.[0]).toMatchObject({ filename: "r.pdf", contentType: "application/pdf" });
	});
});
