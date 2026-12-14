import { describe, expect, it } from "vitest";
import { betterAuthKeyConfig, betterAuthSecrets, secretKeyring, secretVersion } from "./secrets";

const CURRENT = "current-secret-current-secret-0001";
const PREVIOUS = "previous-secret-previous-secret-02";
const ORIGINAL = "original-secret-original-secret-03";

describe("the BETTER_AUTH_SECRET keyring", () => {
	it("changes nothing for better-auth until a rotation starts", () => {
		expect(betterAuthSecrets({ BETTER_AUTH_SECRET: CURRENT })).toEqual({ secret: CURRENT });
	});

	it("during a rotation, signs with the new secret and still decrypts with every previous one", () => {
		const config = betterAuthSecrets({
			BETTER_AUTH_SECRET: CURRENT,
			BETTER_AUTH_SECRET_PREVIOUS: `${PREVIOUS}, ${ORIGINAL}`,
		});
		expect(config.secrets?.map((entry) => entry.value)).toEqual([CURRENT, PREVIOUS, ORIGINAL]);
		// Data written before the first rotation carries no version: the oldest secret reads it.
		expect(config.secret).toBe(ORIGINAL);
	});

	it("numbers a secret the same way every time, so a value written today opens after a restart", () => {
		expect(secretVersion(CURRENT)).toBe(secretVersion(CURRENT));
		expect(secretVersion(CURRENT)).not.toBe(secretVersion(PREVIOUS));
		const key = betterAuthKeyConfig({ BETTER_AUTH_SECRET: CURRENT, BETTER_AUTH_SECRET_PREVIOUS: PREVIOUS });
		expect(typeof key === "object" && key.currentVersion).toBe(secretVersion(CURRENT));
	});

	it("ignores a previous secret equal to the current one", () => {
		expect(secretKeyring({ BETTER_AUTH_SECRET: CURRENT, BETTER_AUTH_SECRET_PREVIOUS: CURRENT }).previous).toEqual([]);
	});
});
