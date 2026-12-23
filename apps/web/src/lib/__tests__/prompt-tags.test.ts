import { translateTo } from "@workspace/i18n";
import { describe, expect, it } from "vitest";
import { tagLabel } from "../prompt-tags";

describe("tagLabel", () => {
	it("names the automatic tags in French, and in English for English readers", () => {
		expect(tagLabel("branded")).toBe("Avec la marque");
		expect(tagLabel("unbranded")).toBe("Sans la marque");
		expect(translateTo("en", tagLabel("unbranded"))).toBe("Unbranded");
	});

	it("shows a customer's own tag as written", () => {
		expect(tagLabel("karité")).toBe("karité");
	});
});
