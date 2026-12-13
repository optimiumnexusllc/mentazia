import { describe, expect, it } from "vitest";
import {
	dnsProves,
	fileProves,
	findProof,
	metaProves,
	searchConsoleOnDomain,
	siteDomain,
	streamHost,
} from "./site-verification";

const TOKEN = "0123456789abcdef0123456789abcdef";

describe("which properties a verified domain covers", () => {
	it("accepts the domain, its www and its subdomains, never a parent or a look-alike", () => {
		expect(siteDomain("https://www.Acme.example/fr/")).toBe("acme.example");
		expect(searchConsoleOnDomain("sc-domain:acme.example", "acme.example")).toBe(true);
		expect(searchConsoleOnDomain("sc-domain:shop.acme.example", "acme.example")).toBe(true);
		expect(searchConsoleOnDomain("sc-domain:example", "acme.example")).toBe(false);
		expect(searchConsoleOnDomain("sc-domain:evilacme.example", "acme.example")).toBe(false);
		expect(searchConsoleOnDomain("https://www.acme.example/", "acme.example")).toBe(true);
		expect(searchConsoleOnDomain("http://acme.example/blog/", "acme.example")).toBe(true);
		expect(searchConsoleOnDomain("https://shop.acme.example/", "acme.example")).toBe(false);
		expect(searchConsoleOnDomain("https://victim.example/", "acme.example")).toBe(false);
	});

	it("reads GA4 stream addresses with or without a scheme", () => {
		expect(streamHost("https://www.acme.example")).toBe("www.acme.example");
		expect(streamHost("acme.example")).toBe("acme.example");
		expect(streamHost("")).toBeNull();
	});
});

describe("proofs", () => {
	it("needs the token on a line of its own in the file", () => {
		expect(fileProves(`${TOKEN}\n`, TOKEN)).toBe(true);
		expect(fileProves(`mentazia-site-verification=${TOKEN}`, TOKEN)).toBe(true);
		expect(fileProves(`<p>Page /mentazia-${TOKEN}.txt not found</p>`, TOKEN)).toBe(false);
	});

	it("reads the meta tag in the head only", () => {
		const tag = `<meta content='${TOKEN}' name="Mentazia-Site-Verification" />`;
		expect(metaProves(`<html><head>${tag}</head><body></body></html>`, TOKEN)).toBe(true);
		expect(metaProves(`<html><head></head><body>${tag}</body></html>`, TOKEN)).toBe(false);
		expect(metaProves(`<head><meta name="mentazia-site-verification" content="other"></head>`, TOKEN)).toBe(false);
	});

	it("joins the chunks of a TXT record", () => {
		expect(dnsProves([["v=spf1 -all"], ["mentazia-site-verification=", TOKEN]], TOKEN)).toBe(true);
		expect(dnsProves([["mentazia-site-verification=nope"]], TOKEN)).toBe(false);
	});

	it("ignores a proof served after a redirect to another site", async () => {
		const proof = await findProof("https://acme.example", TOKEN, {
			resolveTxt: async () => [],
			fetchPage: async () => ({ url: "https://attacker.example/x.txt", status: 200, body: TOKEN }),
		});
		expect(proof).toBeNull();
	});
});
