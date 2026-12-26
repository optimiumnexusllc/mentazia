import { runWithLocale } from "@workspace/i18n/server";
import { CITATION_CATEGORIES, CITATION_PAGE_TYPES } from "@workspace/lib/citations/domain-categories";
import { describe, expect, it } from "vitest";
import { categoryMeta, getCategoryLabel, getPageTypeLabel } from "../citations/shared";

describe("citation categories and page types", () => {
	it("are named in French for a French reader", () => {
		const french = runWithLocale("fr", () => [
			...CITATION_CATEGORIES.map(getCategoryLabel),
			...CITATION_PAGE_TYPES.map(getPageTypeLabel),
		]);
		expect(french).toContain("Concurrent");
		for (const english of ["Competitor", "Brand", "Other", "Homepage"]) expect(french).not.toContain(english);
		expect(runWithLocale("fr", () => categoryMeta().other.label)).toBe("Autre");
	});

	it("keep their English names for an English reader", () => {
		expect(runWithLocale("en", () => getCategoryLabel("competitor"))).toBe("Competitor");
		expect(runWithLocale("en", () => categoryMeta().other.label)).toBe("Other");
	});
});
