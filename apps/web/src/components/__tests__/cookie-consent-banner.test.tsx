import { runWithLocale } from "@workspace/i18n/server";
import { CookieConsentPanel } from "@workspace/ui/consent/cookie-consent-banner";
import { REJECT_ALL } from "@workspace/ui/lib/cookie-consent";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

function renderPanel(locale: "fr" | "en"): string {
	const noop = () => {};
	return runWithLocale(locale, () =>
		renderToString(
			<CookieConsentPanel
				policyHref="/legal/cookies"
				expanded
				choice={REJECT_ALL}
				onChoice={noop}
				onExpand={noop}
				onCommit={noop}
			/>,
		),
	);
}

describe("the cookie consent banner", () => {
	it("speaks English on English pages", () => {
		const html = renderPanel("en");
		expect(html).toContain("Accept");
		expect(html).toContain("Reject");
		expect(html).toContain("Analytics");
		expect(html).toContain('aria-label="Cookie consent"');
		expect(html).not.toMatch(/Accepter|Refuser|Statistiques|cookies de statistiques/);
	});

	it("speaks French on French pages", () => {
		const html = renderPanel("fr");
		expect(html).toContain("Accepter");
		expect(html).toContain("Politique de cookies");
	});
});
