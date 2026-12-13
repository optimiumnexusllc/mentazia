import { CREDENTIAL_ENV_NAMES } from "@workspace/config/env-registry";
import { getCredential } from "../secrets";

const SECRET_NAME = /KEY|SECRET|TOKEN|PASSWORD|LOGIN|JSON|DSN|DATABASE_URL|CREDENTIAL/;
const MIN_SECRET_LENGTH = 6;
const MAX_MESSAGE = 300;
const MASK = "[masqué]";

// Shapes of credentials that may sit in an error body even when they are not this server's own:
// Stripe (sk_live_…, rk_test_…), Resend (re_…), OpenAI/Anthropic (sk-…), Google API keys (AIza…),
// Authorization headers, apikey= query strings and PEM private keys.
const SECRET_PATTERNS: RegExp[] = [
	/\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g,
	/\bre_[A-Za-z0-9_]{12,}/g,
	/\bsk-[A-Za-z0-9_-]{16,}/g,
	/\bAIza[0-9A-Za-z_-]{30,}/g,
	/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
	/\b(apikey|api_key|key|token|password)=[^&\s"']+/gi,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

/** The values of this server's secrets: environment variables named like one, and stored credentials. */
export function secretValues(env: Record<string, string | undefined> = process.env): string[] {
	const names = new Set([...Object.keys(env).filter((name) => SECRET_NAME.test(name)), ...CREDENTIAL_ENV_NAMES]);
	const values = [...names].flatMap((name) => {
		const value = getCredential(name) ?? env[name];
		return value && value.length >= MIN_SECRET_LENGTH ? [value] : [];
	});
	// Longest first, so a secret that contains another is masked whole.
	return [...new Set(values)].sort((a, b) => b.length - a.length);
}

/** A message fit for a terminal, a log or an admin page: no secret, one line, bounded. */
export function redact(message: string, secrets: readonly string[] = secretValues()): string {
	let out = message;
	for (const secret of secrets) out = out.split(secret).join(MASK);
	for (const pattern of SECRET_PATTERNS) {
		out = out.replace(pattern, (match, name?: string) =>
			typeof name === "string" && match.includes("=") ? `${name}=${MASK}` : MASK,
		);
	}
	const line = out.replace(/\s+/g, " ").trim();
	return line.length > MAX_MESSAGE ? `${line.slice(0, MAX_MESSAGE - 1)}…` : line;
}
