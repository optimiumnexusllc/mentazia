/**
 * Cloudflare Turnstile on the public site's forms, checked by the server. It is on only
 * when both keys are set (TURNSTILE_SECRET_KEY, VITE_TURNSTILE_SITE_KEY); the widget
 * (marketing/tools/captcha-field.tsx) needs no React and puts its token in the form.
 */

type Env = Record<string, string | undefined>;

export const CAPTCHA_FIELD = "cf-turnstile-response";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TOKEN_MAX = 2048;
const VERIFY_TIMEOUT_MS = 10_000;
// Cloudflare's test secrets ("1x0000…AA", "2x0000…AA", "3x0000…AA") answer for any hostname.
// https://regex101.com/?flavor=javascript&regex=%5E%5B123%5Dx0%7B20%2C%7D&flags=&testString=1x0000000000000000000000000000000AA%0A0x4AAAAAAA
const TEST_SECRET = /^[123]x0{20,}/;

/** The widget's public key while protection is on, else null. */
export function publicCaptchaSiteKey(env: Env = process.env): string | null {
	const secret = env.TURNSTILE_SECRET_KEY?.trim();
	const siteKey = env.VITE_TURNSTILE_SITE_KEY?.trim();
	return secret && siteKey ? siteKey : null;
}

function hostnameOf(url: string | undefined): string | null {
	try {
		return url ? new URL(url).hostname : null;
	} catch {
		return null;
	}
}

export interface VerifyDeps {
	env?: Env;
	fetch?: typeof fetch;
}

/** Whether the visitor passed the challenge; always true while protection is off. */
export async function verifyCaptcha(
	token: string | null,
	remoteIp: string,
	{ env = process.env, fetch: fetcher = fetch }: VerifyDeps = {},
): Promise<boolean> {
	if (!publicCaptchaSiteKey(env)) return true;
	const secret = env.TURNSTILE_SECRET_KEY?.trim() ?? "";
	if (!token || token.length > TOKEN_MAX) return false;
	const body = new URLSearchParams({ secret, response: token });
	if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);
	try {
		const response = await fetcher(SITEVERIFY, {
			method: "POST",
			body,
			signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
		});
		if (!response.ok) return false;
		const answer = (await response.json()) as { success?: unknown; hostname?: unknown };
		if (answer.success !== true) return false;
		if (TEST_SECRET.test(secret)) return true;
		const allowed = [hostnameOf(env.PUBLIC_SITE_URL), hostnameOf(env.APP_URL)].filter(Boolean);
		return allowed.length === 0 || allowed.includes(String(answer.hostname));
	} catch (error) {
		console.error("[turnstile] verification failed", error);
		return false;
	}
}
