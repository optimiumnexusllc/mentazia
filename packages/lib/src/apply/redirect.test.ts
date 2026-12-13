import { describe, expect, it } from "vitest";
import { AssetValidationError, checkRedirect, sitePath, validateAsset } from "./validate";

const DOMAIN = "acme.example";
const SITE = "https://www.acme.example";
const MOVED = 301;

function refusal(run: () => unknown): string | null {
	try {
		run();
		return null;
	} catch (error) {
		return error instanceof AssetValidationError ? error.code : "other";
	}
}

describe("redirects", () => {
	it.each([
		`${SITE}//evil.example/x`,
		`${SITE}/\\evil.example`,
		"/\\evil.example",
		"//evil.example/x",
		"https://evil.example/x",
		"/a\tb",
	])("never lead off the brand's site: %s", (target) => {
		expect(refusal(() => sitePath(target, DOMAIN))).not.toBeNull();
		expect(
			refusal(() => validateAsset("redirect", { from: "/old", to: target, status: MOVED }, DOMAIN)),
		).not.toBeNull();
	});

	it.each([
		["/old", "/old/"],
		["/old/", "/old"],
		["/old", "/old?ref=1"],
		["/old", `${SITE}/old/#top`],
		[`${SITE}/old/`, "/old?utm=x"],
	])("never loop back to their own page: %s → %s", (from, to) => {
		expect(refusal(() => checkRedirect(from, to, DOMAIN))).toBe("bad-redirect");
	});

	it("refuse a source with a query, which no channel can match, and the home page", () => {
		expect(refusal(() => checkRedirect("/old?x=1", "/new", DOMAIN))).toBe("bad-redirect");
		expect(refusal(() => checkRedirect(`${SITE}/old?x=1`, "/new", DOMAIN))).toBe("bad-redirect");
		expect(refusal(() => checkRedirect("/", "/new", DOMAIN))).toBe("bad-redirect");
	});

	it("keep ordinary same-site redirects, full URLs turned into paths", () => {
		expect(checkRedirect(`${SITE}/ancien`, `${SITE}/nouveau?ref=1`, DOMAIN)).toEqual({
			from: "/ancien",
			to: "/nouveau?ref=1",
		});
		expect(checkRedirect("/old", "/old/new", DOMAIN)).toEqual({ from: "/old", to: "/old/new" });
		expect(validateAsset("redirect", { from: "/a", to: "https://blog.acme.example/b", status: MOVED }, DOMAIN)).toEqual(
			{
				kind: "redirect",
				payload: { from: "/a", to: "/b", status: MOVED },
			},
		);
	});
});
