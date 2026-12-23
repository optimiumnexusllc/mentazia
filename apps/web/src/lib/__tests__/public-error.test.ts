import { runWithLocale } from "@workspace/i18n/server";
import { ApplyError } from "@workspace/lib/apply";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ClientAccessError } from "@/lib/auth/helpers";
import { toPublicError } from "@/lib/public-error";

function pgError(message: string): Error {
	return Object.assign(new Error(message), { severity: "ERROR", code: "2201X", routine: "int8range" });
}

describe("toPublicError, what a failing server function tells the browser", () => {
	it("replaces a failed query by a generic message with a reference, never the SQL or its parameters", () => {
		const failure = new DrizzleQueryError(
			'select "id" from "brands" where "organization_id" = $1 offset $2',
			["org-secret", -20],
			pgError("OFFSET must not be negative"),
		);
		const outcome = toPublicError(failure);
		expect(outcome.kind).toBe("replace");
		const shown = outcome.error as Error;
		const serialized = JSON.stringify({ ...shown, message: shown.message });
		expect(serialized).not.toMatch(/select|org-secret|OFFSET|brands/i);
		expect(outcome.kind === "replace" && shown.message).toContain(outcome.kind === "replace" ? outcome.reference : "");
	});

	it("replaces a database error even when the app wrapped it", () => {
		const wrapped = new Error("Could not save", {
			cause: pgError('duplicate key value violates unique constraint "x"'),
		});
		expect(toPublicError(wrapped).kind).toBe("replace");
	});

	it("replaces a programming error, whose message describes the code", () => {
		expect(toPublicError(new TypeError("Cannot read properties of undefined (reading 'id')")).kind).toBe("replace");
	});

	it("lets a message written for people through, without its cause", () => {
		const error = new Error("Forbidden: Client access is read-only", { cause: { internal: true } });
		const outcome = toPublicError(error);
		expect(outcome).toEqual({ kind: "pass", error });
		expect("cause" in (outcome.error as Error)).toBe(false);
	});

	it("lets the app's own error classes through with the message written for the customer", () => {
		const unverified = new ApplyError("unverified");
		expect(toPublicError(unverified)).toEqual({ kind: "pass", error: unverified });
		expect(unverified.message).toBe(new ApplyError("unverified").message);
		const denied = new ClientAccessError("Forbidden: Client access is read-only");
		expect(toPublicError(denied)).toEqual({ kind: "pass", error: denied });
	});

	it("keeps an app error's message even when a runtime error caused it, and drops the cause", () => {
		const unreachable = new ApplyError("network", { cause: new TypeError("fetch failed") });
		const outcome = toPublicError(unreachable);
		expect(outcome.kind).toBe("pass");
		expect("cause" in (outcome.error as Error)).toBe(false);
	});

	it("still replaces an app error whose message quotes the database", () => {
		const leaky = new ClientAccessError('duplicate key value violates unique constraint "members_pkey"');
		expect(toPublicError(leaky).kind).toBe("replace");
	});

	it("turns a rejected input into its sentences, in the reader's language, rather than the issue list", () => {
		const schema = z.object({
			name: z.string().min(1, "Donnez un nom à la clé"),
			brandIds: z.array(z.string()).min(1, "Choisissez au moins une marque, ou laissez la clé sans restriction"),
		});
		const issues = schema.safeParse({ name: "", brandIds: [] }).error?.issues;
		// What TanStack Start throws when a server function's validator refuses its input.
		const rejected = new Error(JSON.stringify(issues, undefined, 2));

		const english = runWithLocale("en", () => toPublicError(rejected));
		expect(english.kind).toBe("pass");
		expect((english.error as Error).message).toBe(
			"Give the key a name. Choose at least one brand, or leave the key unrestricted.",
		);
		const french = runWithLocale("fr", () => toPublicError(new Error(JSON.stringify(issues))));
		expect((french.error as Error).message).toBe(
			"Donnez un nom à la clé. Choisissez au moins une marque, ou laissez la clé sans restriction.",
		);
	});

	it("leaves a message that only looks like a list alone", () => {
		const error = new Error('["not", "issues"]');
		expect((toPublicError(error).error as Error).message).toBe('["not", "issues"]');
	});

	it("leaves redirects and other thrown values alone", () => {
		const redirect = { to: "/auth/login", isRedirect: true };
		expect(toPublicError(redirect)).toEqual({ kind: "pass", error: redirect });
	});
});
