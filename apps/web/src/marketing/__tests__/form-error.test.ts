import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it } from "vitest";
import { formError } from "../tools/form-error";

const schemaFailure = (field: string) =>
	new Error(JSON.stringify([{ code: "invalid_format", path: [field], message: "Invalid email address" }]));

describe("formError", () => {
	it("turns a schema failure into one sentence naming the field, in the visitor's language", () => {
		expect(runWithLocale("fr", () => formError(schemaFailure("email"), "Échec"))).toEqual({
			message: "Saisissez une adresse e-mail valide, par exemple vous@entreprise.com.",
			field: "email",
		});
		expect(runWithLocale("en", () => formError(schemaFailure("contactEmail"), "Failed")).message).toBe(
			"Enter a valid email address, for example you@company.com.",
		);
	});

	it("never shows raw schema output", () => {
		const unknownField = formError(schemaFailure("offer"), "Fallback");
		expect(unknownField).toEqual({ message: "Fallback", field: "offer" });
		expect(formError(new Error("[not json"), "Fallback").message).toBe("Fallback");
	});

	it("keeps messages the server wrote for people", () => {
		const message = "Trop de demandes. Réessayez demain ou écrivez-nous.";
		expect(formError(new Error(message), "Fallback")).toEqual({ message });
		expect(formError("boom", "Fallback")).toEqual({ message: "Fallback" });
	});
});
