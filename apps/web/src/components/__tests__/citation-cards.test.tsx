import { runWithLocale } from "@workspace/i18n/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RecentChangesCard } from "../citations/recent-changes-card";
import { RedditCard } from "../citations/reddit-card";
import { formatPeriodLabel } from "../citations/shared";

const NO_CHANGES = { newUrls: [], droppedUrls: [], newDomains: [], droppedDomains: [] };

describe("citation cards", () => {
	it("names the period in a French sentence", () => {
		const html = runWithLocale("fr", () =>
			renderToStaticMarkup(<RecentChangesCard whatsChanged={NO_CHANGES} days={30} />),
		);
		expect(html).toContain("Évolution des citations IA sur les 30 derniers jours");
		expect(html).not.toMatch(/\b(month|days|hours|week)\b/);
		expect(runWithLocale("fr", () => formatPeriodLabel(1))).toBe("les dernières 24 heures");
		expect(runWithLocale("en", () => formatPeriodLabel(30))).toBe("the last month");
	});

	it("gives the link to a subreddit a name screen readers can announce", () => {
		const subreddit = {
			name: "r/senegal",
			count: 3,
			newPages: 0,
			totalPages: 1,
			allNew: false,
			hasDropped: false,
			urls: [],
		};
		const html = runWithLocale("fr", () => renderToStaticMarkup(<RedditCard subreddits={[subreddit]} />));
		expect(html).toContain('aria-label="Ouvrir r/senegal sur Reddit"');
	});
});
