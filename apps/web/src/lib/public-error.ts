/**
 * What a server function may tell the browser when it fails. TanStack Start
 * serializes a thrown error with its message and every own property, so a
 * failed query would otherwise hand over the SQL, its parameters and the
 * database's own detail. Messages the app wrote for people pass through, minus
 * any `cause`; anything from the database or the runtime becomes a generic
 * message with a reference that the server log carries too.
 */

import { randomBytes } from "node:crypto";
import { t, tl } from "@workspace/i18n";

const MAX_CAUSE_DEPTH = 5;
const REFERENCE_BYTES = 6;

/** Thrown by the runtime or a driver, never written for a person. */
const INTERNAL_NAMES = new Set([
	"DrizzleQueryError",
	"DatabaseError",
	"PostgresError",
	"TypeError",
	"ReferenceError",
	"SyntaxError",
	"RangeError",
	"EvalError",
	"URIError",
	"AggregateError",
]);

// Driver and SQL wording that a hand-written message never carries: matches "Failed query: select …",
// "duplicate key value violates unique constraint", "OFFSET must not be negative"; keeps "Forbidden: Client access is read-only".
// https://regex101.com/?regex=Failed%20query%7C%5Cbparams%3A%7Cviolates%20.%2Aconstraint%7Cduplicate%20key%7C%5Cb%28relation%7Ccolumn%29%20%22%7Csyntax%20error%20at%20or%20near%7Cinvalid%20input%20syntax%7Cmust%20not%20be%20negative%7CECONNREFUSED%7CETIMEDOUT&flags=i
const INTERNAL_WORDING =
	/Failed query|\bparams:|violates .*constraint|duplicate key|\b(relation|column) "|syntax error at or near|invalid input syntax|must not be negative|ECONNREFUSED|ETIMEDOUT/i;

/** What a database driver puts on its errors, whatever it names them; no app error class carries these. */
function fromDriver(error: Error): boolean {
	return (
		Object.hasOwn(error, "severity") ||
		Object.hasOwn(error, "routine") ||
		(Object.hasOwn(error, "query") && Object.hasOwn(error, "params"))
	);
}

/**
 * An error class of its own (ApplyError, ClientAccessError, BillingAccessError…), once
 * the runtime and driver classes are ruled out, carries a message written for the
 * reader; its cause is for the server log, not the browser.
 */
function isDomainError(error: Error): boolean {
	return error.constructor !== Error;
}

export function looksInternal(error: unknown, depth = 0): boolean {
	if (!(error instanceof Error) || depth > MAX_CAUSE_DEPTH) return false;
	if (INTERNAL_NAMES.has(error.name) || INTERNAL_NAMES.has(error.constructor?.name ?? "")) return true;
	if (fromDriver(error) || INTERNAL_WORDING.test(error.message)) return true;
	if (isDomainError(error)) return false;
	return looksInternal(error.cause, depth + 1);
}

export function errorReference(): string {
	return randomBytes(REFERENCE_BYTES).toString("hex");
}

export function internalErrorMessage(reference: string): string {
	return tl(
		`Une erreur interne est survenue. Réessayez ou contactez le support (réf. ${reference}).`,
		`An internal error occurred. Try again or contact support (ref. ${reference}).`,
	);
}

export type PublicErrorOutcome =
	| { kind: "pass"; error: unknown }
	| { kind: "replace"; error: Error; reference: string };

/**
 * A server function's validator throws its issues as JSON; their messages were written
 * for the reader, the list around them was not.
 */
function issueSentences(message: string): string | null {
	if (!message.startsWith("[")) return null;
	let issues: unknown;
	try {
		issues = JSON.parse(message);
	} catch {
		return null;
	}
	if (!Array.isArray(issues) || issues.length === 0) return null;
	const texts = issues.map((issue) => (issue as { message?: unknown } | null)?.message);
	if (!texts.every((text): text is string => typeof text === "string" && text.length > 0)) return null;
	return texts.map((text) => `${t(text).replace(/\.$/, "")}.`).join(" ");
}

/** Decides what the browser sees; the caller logs the original when it is replaced. */
export function toPublicError(error: unknown, reference = errorReference()): PublicErrorOutcome {
	if (!(error instanceof Error)) return { kind: "pass", error };
	if (looksInternal(error)) {
		return { kind: "replace", error: new Error(internalErrorMessage(reference)), reference };
	}
	const sentences = issueSentences(error.message);
	if (sentences) error.message = sentences;
	if ("cause" in error) {
		// Own property, so it would be serialized; the message is what was meant for the reader.
		delete (error as { cause?: unknown }).cause;
	}
	return { kind: "pass", error };
}
