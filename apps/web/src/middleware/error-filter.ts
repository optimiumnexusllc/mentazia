import * as Sentry from "@sentry/tanstackstart-react";
import { createMiddleware } from "@tanstack/react-start";
import { errorReference, looksInternal, toPublicError } from "@/lib/public-error";

const references = new WeakMap<object, string>();

/**
 * Just inside Sentry's own middleware, which sends the one event for the error:
 * the reference the browser will show is on that event's scope before it goes.
 */
export const errorReferenceMiddleware = createMiddleware({ type: "function" }).server(async ({ next }) => {
	try {
		return await next();
	} catch (error) {
		if (error instanceof Error && looksInternal(error)) {
			const reference = errorReference();
			references.set(error, reference);
			Sentry.getCurrentScope().setTag("error_reference", reference);
		}
		throw error;
	}
});

/** Outermost, so Sentry and the server log see the original before the browser gets the generic one. */
export const errorFilterMiddleware = createMiddleware({ type: "function" }).server(async ({ next, serverFnMeta }) => {
	try {
		return await next();
	} catch (error) {
		const known = error instanceof Error ? references.get(error) : undefined;
		const outcome = toPublicError(error, known);
		if (outcome.kind === "replace") {
			console.error(`[server-fn] ${serverFnMeta?.name ?? "unknown"} failed (ref. ${outcome.reference}):`, error);
		}
		throw outcome.error;
	}
});
