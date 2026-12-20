import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it } from "vitest";
import { copyButtonLabel, copyText } from "../copy-button";

describe("the copy button", () => {
	it("says copied only once the clipboard took the text", async () => {
		const taken: string[] = [];
		await expect(copyText("sk_live", { writeText: async (text) => void taken.push(text) })).resolves.toBe("copied");
		expect(taken).toEqual(["sk_live"]);
	});

	it("admits it failed when the clipboard refuses or is missing", async () => {
		const refusing = { writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) };
		await expect(copyText("sk_live", refusing)).resolves.toBe("failed");
		await expect(copyText("sk_live", undefined)).resolves.toBe("failed");
		expect(runWithLocale("fr", () => copyButtonLabel("failed"))).toBe("Copie impossible, sélectionnez le texte");
	});

	it("names what it copies in the reader's language", () => {
		expect(runWithLocale("fr", () => copyButtonLabel(null, "la clé"))).toBe("Copier la clé");
		expect(runWithLocale("en", () => copyButtonLabel(null, "the key"))).toBe("Copy the key");
	});
});
