import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { describe, expect, it } from "vitest";
import { betterAuthKeyConfig, betterAuthSecrets, secretKeyring, secretVersion } from "./secrets";

const CURRENT = "current-secret-current-secret-0001";
const PREVIOUS = "previous-secret-previous-secret-02";
const ORIGINAL = "original-secret-original-secret-03";

describe("the BETTER_AUTH_SECRET keyring", () => {
	it("keeps better-auth on versioned secrets before any rotation, reading older unversioned data", async () => {
		const env = { BETTER_AUTH_SECRET: CURRENT };
		expect(betterAuthSecrets(env)).toEqual({
			secret: CURRENT,
			secrets: [{ version: secretVersion(CURRENT), value: CURRENT }],
		});
		const unversioned = await symmetricEncrypt({ key: CURRENT, data: "written before versioning" });
		expect(await symmetricDecrypt({ key: betterAuthKeyConfig(env), data: unversioned })).toBe(
			"written before versioning",
		);
	});

	it("still reads what a rotation rewrote once the previous secret is removed", async () => {
		const before = { BETTER_AUTH_SECRET: PREVIOUS };
		const during = { BETTER_AUTH_SECRET: CURRENT, BETTER_AUTH_SECRET_PREVIOUS: PREVIOUS };
		const after = { BETTER_AUTH_SECRET: CURRENT, BETTER_AUTH_SECRET_PREVIOUS: "" };

		const unversioned = await symmetricEncrypt({ key: PREVIOUS, data: "totp secret" });
		const beforeRotation = await symmetricEncrypt({ key: betterAuthKeyConfig(before), data: "backup codes" });
		const reseal = async (data: string) =>
			symmetricEncrypt({
				key: betterAuthKeyConfig(during),
				data: await symmetricDecrypt({ key: betterAuthKeyConfig(during), data }),
			});
		const rewritten = [await reseal(unversioned), await reseal(beforeRotation)];
		const enrolledDuring = await symmetricEncrypt({ key: betterAuthKeyConfig(during), data: "new totp secret" });

		const read = (data: string) => symmetricDecrypt({ key: betterAuthKeyConfig(after), data });
		expect(await Promise.all([...rewritten, enrolledDuring].map(read))).toEqual([
			"totp secret",
			"backup codes",
			"new totp secret",
		]);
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
