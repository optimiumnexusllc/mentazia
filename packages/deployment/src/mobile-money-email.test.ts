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

	it("states the end of a period in UTC, as it is computed", () => {
		const periodEnd = new Date("2027-01-31T23:30:00Z");
		const reminder = prepaidReminderEmail({ orgName: "Acme", plan: "pro", periodEnd, daysLeft: 1, url: "https://x" });
		expect(reminder.text).toMatch(/31 (janvier|January) 2027 (à|at) 23:30 UTC/);
		const receipt = prepaidReceiptEmail({
			orgName: "Acme",
			plan: "pro",
			months: 1,
			amount: AMOUNT,
			currency: "XOF",
			provider: "flutterwave",
			reference: "MZM0",
			paymentMethod: null,
			payerPhoneMasked: null,
			paidAt: new Date("2026-12-31T23:30:00Z"),
			periodEnd,
			url: "https://x",
		});
		expect(receipt.text).toContain("23:30 UTC");
	});

	it("does not promise the free plan when a paid period ends", () => {
		const ended = prepaidEndedEmail({ orgName: "Acme", url: "https://x" });
		const reminder = prepaidReminderEmail({
			orgName: "Acme",
			plan: "pro",
			periodEnd: new Date(),
			daysLeft: WEEK,
			url: "https://x",
		});
		expect(`${ended.text} ${reminder.text}`).not.toMatch(/gratuite|free plan/);
	});
});
