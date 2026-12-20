import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { Route } from "@/routes/auth/login";

type BeforeLoad = (args: { context: unknown; search: Record<string, unknown> }) => Promise<unknown>;
const beforeLoad = Route.options.beforeLoad as unknown as BeforeLoad;

describe("the sign-in page of a local instance", () => {
	it("sends the first visitor to create the owner account before rendering anything", async () => {
		const context = { clientConfig: { mode: "local", hasUsers: false }, queryClient: {} };
		const thrown = await beforeLoad({ context, search: {} }).catch((error: unknown) => error);
		expect(isRedirect(thrown)).toBe(true);
		expect((thrown as { options: { to?: string } }).options.to).toBe("/auth/register");
	});

	it("signs in once the instance has an account", async () => {
		const queryClient = { fetchQuery: async () => null };
		const context = { clientConfig: { mode: "local", hasUsers: true }, queryClient };
		await expect(beforeLoad({ context, search: {} })).resolves.toBeUndefined();
	});
});
