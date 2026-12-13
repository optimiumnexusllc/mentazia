/**
 * The visitor's address, for rate limits only. Forwarding headers are written by whoever sends the request, so only
 * the entries our own proxies add can be believed: X-Forwarded-For is read from the right, skipping
 * TRUSTED_PROXY_HOPS - 1 proxies (default 1: the Caddy in front of the app, which replaces whatever the client sent).
 * CF-Connecting-IP is read only behind Cloudflare (TRUST_CLOUDFLARE=1), when the origin accepts nothing else.
 */

const DEFAULT_TRUSTED_HOPS = 1;
const MAX_TRUSTED_HOPS = 10;

type Env = Record<string, string | undefined>;

export function trustedProxyHops(env: Env = process.env): number {
	const raw = env.TRUSTED_PROXY_HOPS?.trim();
	if (!raw) return DEFAULT_TRUSTED_HOPS;
	const hops = Number(raw);
	return Number.isInteger(hops) && hops >= 0 && hops <= MAX_TRUSTED_HOPS ? hops : DEFAULT_TRUSTED_HOPS;
}

export function clientAddress(headers: Headers, env: Env = process.env): string {
	if (env.TRUST_CLOUDFLARE === "1") {
		const cloudflare = headers.get("cf-connecting-ip")?.trim();
		if (cloudflare) return cloudflare;
	}
	const hops = trustedProxyHops(env);
	if (hops === 0) return "unknown";
	const chain = (headers.get("x-forwarded-for") ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean);
	return chain[chain.length - hops] ?? chain[0] ?? "unknown";
}
