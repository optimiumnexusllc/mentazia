/**
 * The server's root secret and the ones it replaced. BETTER_AUTH_SECRET signs
 * and encrypts from now on; BETTER_AUTH_SECRET_PREVIOUS (comma-separated,
 * newest first) only decrypts what was written before a rotation.
 */

import { createHash } from "node:crypto";

type Env = Record<string, string | undefined>;

export interface SecretKeyring {
	current: string;
	previous: string[];
}

const VERSION_HEX_CHARS = 7;
const HEX = 16;

export function secretKeyring(env: Env = process.env): SecretKeyring {
	const current = env.BETTER_AUTH_SECRET ?? "";
	const previous = (env.BETTER_AUTH_SECRET_PREVIOUS ?? "")
		.split(",")
		.map((value) => value.trim())
		.filter((value) => value.length > 0 && value !== current);
	return { current, previous: [...new Set(previous)] };
}

/**
 * A version number better-auth writes into what it encrypts, derived from the
 * secret itself so it stays the same across restarts and rotations without
 * anyone having to number the secrets.
 */
export function secretVersion(secret: string): number {
	return Number.parseInt(createHash("sha256").update(secret).digest("hex").slice(0, VERSION_HEX_CHARS), HEX);
}

/**
 * Better-auth's own encrypted data (TOTP secrets, backup codes, signing keys)
 * follows the same rotation. It always runs with versioned secrets, rotation or
 * not: once a rotation has rewritten that data under the new secret, dropping
 * BETTER_AUTH_SECRET_PREVIOUS must not send better-auth back to the unversioned
 * mode, which cannot read what was rewritten. The legacy secret reads data
 * written before versioning (it carries no version): the current secret before
 * any rotation, the oldest previous one during a rotation.
 */
export function betterAuthSecrets(env: Env = process.env): {
	secret: string | undefined;
	secrets?: { version: number; value: string }[];
} {
	const { current, previous } = secretKeyring(env);
	if (!current) return { secret: undefined };
	return {
		secret: previous[previous.length - 1] ?? current,
		secrets: [current, ...previous].map((value) => ({ version: secretVersion(value), value })),
	};
}

/** The key object better-auth's symmetricEncrypt/symmetricDecrypt take, for re-encrypting outside a request. */
export function betterAuthKeyConfig(
	env: Env = process.env,
): string | { keys: Map<number, string>; currentVersion: number; legacySecret?: string } {
	const config = betterAuthSecrets(env);
	if (!config.secrets) return config.secret ?? "";
	const [first] = config.secrets;
	return {
		keys: new Map(config.secrets.map((entry) => [entry.version, entry.value])),
		currentVersion: first?.version ?? 0,
		...(config.secret && { legacySecret: config.secret }),
	};
}
