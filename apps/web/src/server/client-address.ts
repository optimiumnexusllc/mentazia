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

const IPV6_GROUPS = 8;
const SUBNET_GROUPS = 4;
// An IPv4 address written as IPv6: matches "::ffff:192.0.2.1", not "2001:db8::1".
// https://regex101.com/?flavor=javascript&regex=%5E%3A%3Affff%3A%28%5Cd%7B1%2C3%7D%28%3F%3A%5C.%5Cd%7B1%2C3%7D%29%7B3%7D%29%24&flags=i&testString=%3A%3Affff%3A192.0.2.1%0A2001%3Adb8%3A%3A1
const MAPPED_IPV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
// A link-local zone suffix: matches "%eth0" in "fe80::1%eth0".
// https://regex101.com/?flavor=javascript&regex=%25.*%24&flags=&testString=fe80%3A%3A1%25eth0
const ZONE = /%.*$/;

function ipv6Groups(address: string): string[] | null {
	const [head = "", tail, extra] = address.split("::");
	if (extra !== undefined) return null;
	const left = head ? head.split(":") : [];
	const right = tail ? tail.split(":") : [];
	const missing = IPV6_GROUPS - left.length - right.length;
	if (tail === undefined ? missing !== 0 : missing < 1) return null;
	return [...left, ...Array.from({ length: Math.max(0, missing) }, () => "0"), ...right];
}

/**
 * The key a visitor's address is limited under. An IPv6 subscriber usually holds a whole /64,
 * so addresses are grouped by their first four groups; IPv4 (and IPv4 written as IPv6) stays whole.
 */
export function addressGroup(address: string): string {
	const trimmed = address.trim().toLowerCase().replace(ZONE, "");
	const mapped = MAPPED_IPV4.exec(trimmed);
	if (mapped?.[1]) return mapped[1];
	if (!trimmed.includes(":")) return trimmed;
	const groups = ipv6Groups(trimmed);
	if (!groups) return trimmed;
	return `${groups
		.slice(0, SUBNET_GROUPS)
		.map((group) => (Number.parseInt(group, 16) || 0).toString(16))
		.join(":")}::/64`;
}
