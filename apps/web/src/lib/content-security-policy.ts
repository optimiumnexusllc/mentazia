/**
 * The Content-Security-Policy of the app's pages. With a nonce, only scripts
 * carrying it run, and whatever they load (`'strict-dynamic'`); no inline
 * script without it, so an injected `<script>` does nothing. Without one
 * (Vite's dev server injects un-nonced inline scripts) the policy falls back
 * to `'unsafe-inline'`; pages sent without React get their own, stricter one.
 */
import { AD_TAG_CSP } from "@workspace/ui/lib/ad-tags";

const SCRIPT_HOSTS = `https://*.clarity.ms https://*.posthog.com https://*.crisp.chat https://challenges.cloudflare.com ${AD_TAG_CSP.script}`;

function scriptSource(nonce: string | undefined, hashes: readonly string[]): string {
	// Hosts stay for browsers without 'strict-dynamic' (they ignore it and use the list); the others ignore the list.
	// Hashes allow known inline scripts added after rendering, which carry no nonce (the public site's script).
	return nonce
		? `script-src 'self' 'nonce-${nonce}' ${hashes.map((hash) => `${hash} `).join("")}'strict-dynamic' ${SCRIPT_HOSTS}`
		: `script-src 'self' 'unsafe-inline' ${SCRIPT_HOSTS}`;
}

export function contentSecurityPolicy(nonce?: string, scriptHashes: readonly string[] = []): string {
	return [
		"default-src 'self'",
		scriptSource(nonce, scriptHashes),
		`style-src 'self' 'unsafe-inline' https://*.crisp.chat ${AD_TAG_CSP.style}`,
		"img-src 'self' data: https: https://c.bing.com",
		`font-src 'self' data: https://*.crisp.chat ${AD_TAG_CSP.font}`,
		"media-src 'self' https://*.crisp.chat",
		// The chatbox runs its background work in a blob worker.
		"worker-src 'self' blob: https://*.crisp.chat",
		`frame-src 'self' https://*.crisp.chat https://challenges.cloudflare.com ${AD_TAG_CSP.frame}`,
		`connect-src 'self' https://*.posthog.com https://*.sentry.io https://*.clarity.ms https://c.bing.com https://*.crisp.chat wss://*.relay.crisp.chat wss://*.relay.rescue.crisp.chat ${AD_TAG_CSP.connect}`,
		"object-src 'none'",
		"frame-ancestors 'none'",
		"base-uri 'self'",
		"form-action 'self'",
	].join("; ");
}
