import { describe, expect, it } from "vitest";
import { originAllowed } from "@/server/ai-collect";
import { clientAddress } from "@/server/client-address";

const headers = (init: Record<string, string>) => new Headers(init);

describe("clientAddress", () => {
	it("reads the entry our proxy added, not the one the client wrote", () => {
		const forged = headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.7" });
		expect(clientAddress(forged, {})).toBe("198.51.100.7");
		expect(clientAddress(forged, { TRUSTED_PROXY_HOPS: "2" })).toBe("1.2.3.4");
	});

	it("ignores CF-Connecting-IP unless the app sits behind Cloudflare", () => {
		const request = headers({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "198.51.100.7" });
		expect(clientAddress(request, {})).toBe("198.51.100.7");
		expect(clientAddress(request, { TRUST_CLOUDFLARE: "1" })).toBe("1.2.3.4");
	});

	it("trusts no forwarding header with zero hops", () => {
		expect(clientAddress(headers({ "x-forwarded-for": "198.51.100.7" }), { TRUSTED_PROXY_HOPS: "0" })).toBe("unknown");
	});

	it("falls back to the default for a malformed setting", () => {
		const request = headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.7" });
		expect(clientAddress(request, { TRUSTED_PROXY_HOPS: "many" })).toBe("198.51.100.7");
	});
});

describe("originAllowed", () => {
	it("accepts the brand's site and its subdomains only", () => {
		expect(originAllowed("https://www.acme.example", "https://acme.example")).toBe(true);
		expect(originAllowed("https://shop.acme.example", "https://www.acme.example")).toBe(true);
		expect(originAllowed("https://evil.example", "https://acme.example")).toBe(false);
		expect(originAllowed("https://notacme.example", "https://acme.example")).toBe(false);
	});

	it("refuses a request without an Origin, which no browser sends", () => {
		expect(originAllowed(null, "https://acme.example")).toBe(false);
		expect(originAllowed("null", "https://acme.example")).toBe(false);
	});
});
