import * as Sentry from "@sentry/tanstackstart-react";
import { createMiddleware } from "@tanstack/react-start";
import { toPublicError } from "@/lib/public-error";

/** Outermost, so Sentry and the server log see the original before the browser gets the generic one. */
export const errorFilterMiddleware = createMiddleware({ type: "function" }).server(async ({ next, serverFnMeta }) => {
	try {
		return await next();
	} catch (error) {
		const outcome = toPublicError(error);
		if (outcome.kind === "replace") {
			console.error(`[server-fn] ${serverFnMeta?.name ?? "unknown"} failed (ref. ${outcome.reference}):`, error);
			Sentry.withScope((scope) => {
				scope.setTag("error_reference", outcome.reference);
				Sentry.captureException(error);
			});
		}
		throw outcome.error;
	}
});
