import { describe, expect, it } from "vitest";
import {
	newServiceRequestEmail,
	serviceClientUpdateEmail,
	serviceRequestReceivedEmail,
	serviceTeamUpdateEmail,
} from "./service-email";

describe("GEO services e-mails", () => {
	it("escapes what customers and the team typed", () => {
		const mail = newServiceRequestEmail({
			offerName: "Croissance",
			company: "<b>Acme</b>",
			contactName: "Awa",
			contactEmail: "awa@example.com",
			contactPhone: "",
			website: "",
			country: "",
			interests: [],
			message: '<script>alert("x")</script>',
			source: "site",
			url: "https://app.mentazia.com/admin/services/1",
		});
		expect(mail.html).not.toContain("<script>");
		expect(mail.html).toContain("&lt;b&gt;Acme&lt;/b&gt;");
		expect(mail.subject).toContain("<b>Acme</b>");
	});

	it("asks the customer to approve, in their language", () => {
		const fr = serviceClientUpdateEmail({
			update: "review",
			title: "Page « PME »",
			brandName: "Banque & Co",
			locale: "fr",
			url: "https://app.mentazia.com/x",
		});
		expect(fr.subject).toBe("À valider : Page « PME »");
		expect(fr.html).toContain("Banque &amp; Co");
		expect(fr.html).toContain("Rien n’est publié sans votre accord");
		const en = serviceClientUpdateEmail({
			update: "published",
			title: "T",
			brandName: "B",
			detail: "https://x",
			locale: "en",
			url: "u",
		});
		expect(en.subject).toBe("Published: T");
		expect(en.html).toContain("https://x");
	});

	it("acknowledges a public quote and tells the team who answered what", () => {
		expect(
			serviceRequestReceivedEmail({ name: "Koffi", offerName: "Essentiel", locale: "fr", url: "u" }).html,
		).toContain("Bonjour Koffi,");
		const team = serviceTeamUpdateEmail({
			action: "changes_requested",
			title: "Page",
			brandName: "Banque",
			author: "Awa",
			detail: "Ajoutez les frais",
			url: "u",
		});
		expect(team.subject).toBe("Banque : Awa demande des modifications sur « Page »");
		expect(team.html).toContain("Ajoutez les frais");
	});
});
