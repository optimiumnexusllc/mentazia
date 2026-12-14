/**
 * What a server function may tell the browser when it fails. TanStack Start
 * serializes a thrown error with its message and every own property, so a
 * failed query would otherwise hand over the SQL, its parameters and the
 * database's own detail. Messages the app wrote for people pass through, minus
 * any `cause`; anything from the database or the runtime becomes a generic
 * message with a reference that the server log carries too.
 */

import { randomBytes } from "node:crypto";
import { tl } from "@workspace/i18n";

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
	"AggregateError",
]);

const INTERNAL_PROPERTIES = ["query", "params", "severity", "routine", "schema", "table", "constraint", "detail"];

// Driver and SQL wording that a hand-written message never carries: matches "Failed query: select …",
// "duplicate key value violates unique constraint", "OFFSET must not be negative"; keeps "Forbidden: Client access is read-only".
// https://regex101.com/?regex=Failed%20query%7C%5Cbparams%3A%7Cviolates%20.%2Aconstraint%7Cduplicate%20key%7C%5Cb%28relation%7Ccolumn%29%20%22%7Csyntax%20error%20at%20or%20near%7Cinvalid%20input%20syntax%7Cmust%20not%20be%20negative%7CECONNREFUSED%7CETIMEDOUT&flags=i
const INTERNAL_WORDING =
	/Failed query|\bparams:|violates .*constraint|duplicate key|\b(relation|column) "|syntax error at or near|invalid input syntax|must not be negative|ECONNREFUSED|ETIMEDOUT/i;

function looksInternal(error: unknown, depth = 0): boolean {
	if (!(error instanceof Error) || depth > MAX_CAUSE_DEPTH) return false;
	if (INTERNAL_NAMES.has(error.name) || INTERNAL_NAMES.has(error.constructor?.name ?? "")) return true;
	if (INTERNAL_PROPERTIES.some((key) => Object.hasOwn(error, key))) return true;
	if (INTERNAL_WORDING.test(error.message)) return true;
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

/** Decides what the browser sees; the caller logs the original when it is replaced. */
export function toPublicError(error: unknown): PublicErrorOutcome {
	if (!(error instanceof Error)) return { kind: "pass", error };
	if (looksInternal(error)) {
		const reference = errorReference();
		return { kind: "replace", error: new Error(internalErrorMessage(reference)), reference };
	}
	if ("cause" in error) {
		// Own property, so it would be serialized; the message is what was meant for the reader.
		delete (error as { cause?: unknown }).cause;
	}
	return { kind: "pass", error };
}
