import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { runWithLocale } from "@workspace/i18n/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanFeatureTable } from "../plan-comparison";

function render(locale: "fr" | "en") {
	return runWithLocale(locale, () =>
		renderToStaticMarkup(
			<QueryClientProvider client={new QueryClient()}>
				<PlanFeatureTable />
			</QueryClientProvider>,
		),
	);
}

describe("the plan comparison table", () => {
	it("reads entirely in French for a French visitor", () => {
		const html = render("fr");
		expect(html).not.toMatch(/Unlimited|pairings?|\/day/);
		expect(html).toContain("Illimités");
		expect(html).toContain("×/jour");
	});

	it("reads in English for an English visitor", () => {
		const html = render("en");
		expect(html).toContain("Unlimited");
		expect(html).toContain("×/day");
	});
});
