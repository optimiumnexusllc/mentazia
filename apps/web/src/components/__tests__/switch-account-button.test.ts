import { describe, expect, it, vi } from "vitest";
import { switchAccount } from "../switch-account-button";

describe("switching account from an invitation", () => {
	it("ends the session, then sends the visitor to sign in and back to the invitation", async () => {
		const signOut = vi.fn(async () => ({ error: null }));
		const go = vi.fn();
		await expect(switchAccount("/accept-invitation/inv_1", { signOut, go })).resolves.toBe(true);
		expect(signOut).toHaveBeenCalledOnce();
		expect(go).toHaveBeenCalledWith("/auth/login?returnTo=%2Faccept-invitation%2Finv_1");
		expect(signOut.mock.invocationCallOrder[0]).toBeLessThan(go.mock.invocationCallOrder[0]);
	});

	it("stays put when the session could not be ended, rather than bouncing back signed in", async () => {
		const go = vi.fn();
		await expect(switchAccount("/x", { signOut: async () => ({ error: { status: 500 } }), go })).resolves.toBe(false);
		await expect(switchAccount("/x", { signOut: () => Promise.reject(new Error("offline")), go })).resolves.toBe(false);
		expect(go).not.toHaveBeenCalled();
	});
});
