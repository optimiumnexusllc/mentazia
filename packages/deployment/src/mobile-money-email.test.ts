import { describe, expect, it } from "vitest";
import { prepaidEndedEmail, prepaidReceiptEmail, prepaidReminderEmail } from "./mobile-money-email";

const AMOUNT = 447_000;
const QUARTER = 3;
const WEEK = 7;

describe("mobile money e-mails", () => {
	it("gives the receipt's facts in whole CFA francs and escapes the organization name", () => {
		const email = prepaidReceiptEmail({
			orgName: "Acme <script>",
			plan: "pro",
			months: QUARTER,
			amount: AMOUNT,
			currency: "XOF",
			provider: "cinetpay",
			reference: "MZM0123456789ABCDEF0123",
			paymentMethod: "OM",
			payerPhoneMasked: "•••• 78",
			paidAt: new Date("2026-12-14T10:00:00Z"),
			periodEnd: new Date("2027-03-14T10:00:00Z"),
			url: "https://app.example/app/org/acme/settings/billing",
		});
		expect(email.html).not.toContain("<script>");
		expect(email.html).toContain("Acme &lt;script&gt;");
		expect(email.text).toContain("447");
		expect(email.text).toContain("FCFA");
		expect(email.text).toContain("CinetPay");
		expect(email.text).toContain("•••• 78");
		expect(email.text).toContain("MZM0123456789ABCDEF0123");
	});

	it("carries the renewal link and the grace rule in reminders", () => {
		const url = "https://app.example/mobile-money?org=org-1";
		const email = prepaidReminderEmail({
			orgName: "Acme",
			plan: "basic",
			periodEnd: new Date("2026-12-21T00:00:00Z"),
			daysLeft: WEEK,
			url,
		});
		expect(email.html).toContain(url);
		expect(email.text).toContain(url);
		expect(["3 jours", "3 days"].some((phrase) => email.text.includes(phrase))).toBe(true);
		expect(prepaidEndedEmail({ orgName: "Acme", url }).html).toContain(url);
	});
});
