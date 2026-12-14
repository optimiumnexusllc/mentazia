import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({ tags: new Map<string, string>(), captured: [] as unknown[] }));
vi.mock("@sentry/tanstackstart-react", () => {
	const scope = {
		setTag: (key: string, value: string) => {
			sentry.tags.set(key, value);
		},
	};
	return {
		getCurrentScope: () => scope,
		withScope: (callback: (s: typeof scope) => unknown) => callback(scope),
		captureException: (error: unknown) => {
			sentry.captured.push({ error, reference: sentry.tags.get("error_reference") });
		},
	};
});

const { errorFilterMiddleware, errorReferenceMiddleware } = await import("@/middleware/error-filter");

type Next = () => Promise<unknown>;
type Server = (input: { next: Next; serverFnMeta?: { name: string } }) => Promise<unknown>;
const serverOf = (middleware: unknown) => (middleware as { options: { server: Server } }).options.server;

/** Filter, then Sentry's own capture, then the reference: the order start.ts registers them in. */
function chain(fail: () => never): Promise<unknown> {
	const sentryMiddleware: Server = async ({ next }) => {
		try {
			return await next();
		} catch (error) {
			sentry.captured.push({ error, reference: sentry.tags.get("error_reference") });
			throw error;
		}
	};
	return serverOf(errorFilterMiddleware)({
		serverFnMeta: { name: "test" },
		next: () => sentryMiddleware({ next: () => serverOf(errorReferenceMiddleware)({ next: async () => fail() }) }),
	});
}

describe("a server function failing on the database", () => {
	it("reaches Sentry once, tagged with the reference the browser is shown", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const original = new DrizzleQueryError("select 1", ["secret"], new Error("boom"));
		const shown = await chain(() => {
			throw original;
		}).catch((error: unknown) => error as Error);

		expect(sentry.captured).toHaveLength(1);
		const [event] = sentry.captured as { error: unknown; reference: string }[];
		expect(event?.error).toBe(original);
		expect(event?.reference).toBeTruthy();
		expect((shown as Error).message).toContain(event?.reference);
	});
});
