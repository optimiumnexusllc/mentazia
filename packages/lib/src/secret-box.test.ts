import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { needsReseal, openSecret, resealSecret, sealSecret } from "./secret-box";

const OLD = "old-secret-old-secret-old-secret-0001";
const NEW = "new-secret-new-secret-new-secret-0002";
const CONTEXT = "brand_search_settings.bing_api_key";

/** A value as the first version of secret-box wrote it: no key id, no additional data. */
function sealedV1(plain: string, secret: string): string {
	const key = Buffer.from(hkdfSync("sha256", secret, "mentazia-secret-box", "stored-credentials", 32));
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	return ["v1", iv, cipher.getAuthTag(), data]
		.map((part) => (typeof part === "string" ? part : part.toString("base64url")))
		.join(".");
}

describe("secret-box across a rotation of BETTER_AUTH_SECRET", () => {
	it("still opens what the previous secret sealed, so stored credentials survive the rotation", () => {
		const sealed = sealSecret("bing-key", { context: CONTEXT, keys: { current: OLD, previous: [] } });
		expect(openSecret(sealed, { context: CONTEXT, keys: { current: NEW, previous: [] } })).toBeNull();
		expect(openSecret(sealed, { context: CONTEXT, keys: { current: NEW, previous: [OLD] } })).toBe("bing-key");
	});

	it("opens values written before key ids and column binding existed, with either secret", () => {
		const legacy = sealedV1("wp-password", OLD);
		expect(openSecret(legacy, { context: CONTEXT, keys: { current: NEW, previous: [OLD] } })).toBe("wp-password");
		expect(openSecret(legacy, OLD)).toBe("wp-password");
	});

	it("rewrites an old value under the current secret, after which the old one is no longer needed", () => {
		const keys = { current: NEW, previous: [OLD] };
		const legacy = sealedV1("token", OLD);
		expect(needsReseal(legacy, { keys })).toBe(true);
		const resealed = resealSecret(legacy, { context: CONTEXT, keys });
		expect(resealed).not.toBeNull();
		expect(needsReseal(resealed ?? "", { keys })).toBe(false);
		expect(openSecret(resealed ?? "", { context: CONTEXT, keys: { current: NEW, previous: [] } })).toBe("token");
	});

	it("refuses a value copied into another column", () => {
		const sealed = sealSecret("shopify-secret", { context: "revenue_settings.shopify_secret", keys: NEW });
		expect(openSecret(sealed, { context: "revenue_settings.shopify_secret", keys: NEW })).toBe("shopify-secret");
		expect(openSecret(sealed, { context: "brand_edge_sites.token_sealed", keys: NEW })).toBeNull();
	});

	it("refuses a tampered value and an unknown format", () => {
		const sealed = sealSecret("x", { context: CONTEXT, keys: NEW });
		expect(openSecret(`${sealed.slice(0, -2)}xx`, { context: CONTEXT, keys: NEW })).toBeNull();
		expect(openSecret("v9.a.b.c", { context: CONTEXT, keys: NEW })).toBeNull();
	});
});
