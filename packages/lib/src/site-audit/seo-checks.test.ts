import { describe, expect, it } from "vitest";
import {
	brokenLinksCheck,
	canonicalCheck,
	fetchPageSpeed,
	hreflangCheck,
	internalLinks,
	linkTags,
	PAGESPEED_ENDPOINT,
	pageSpeedCheck,
	parsePageSpeed,
} from "./seo-checks";

const page = "https://www.example.com/";
const head = (tags: string) =>
	`<html><head>${tags}</head><body><link rel="canonical" href="https://evil.test/"></body></html>`;

describe("canonical", () => {
	it("passes one absolute canonical on the same site, and ignores links in the body", () => {
		expect(canonicalCheck(head('<link rel="canonical" href="https://www.example.com/">'), page)).toMatchObject({
			status: "pass",
			details: { issue: "" },
		});
		expect(linkTags(head("")).length).toBe(0);
	});

	it("accepts the bare or www host and points out another page", () => {
		const result = canonicalCheck(head("<link href='https://example.com/accueil' rel='canonical'>"), page);
		expect(result).toMatchObject({ status: "pass", details: { issue: "other-page" } });
	});

	it("warns when missing, relative, on another site or on http", () => {
		expect(canonicalCheck(head(""), page).details.issue).toBe("missing");
		expect(canonicalCheck(head('<link rel="canonical" href="/">'), page)).toMatchObject({
			status: "warn",
			details: { issue: "relative" },
		});
		expect(canonicalCheck(head('<link rel="canonical" href="https://autre.com/">'), page).details.issue).toBe(
			"other-site",
		);
		expect(canonicalCheck(head('<link rel="canonical" href="http://www.example.com/">'), page).details.issue).toBe(
			"protocol",
		);
	});

	it("fails on several canonicals or a broken address", () => {
		expect(
			canonicalCheck(
				head(
					'<link rel="canonical" href="https://www.example.com/a"><link rel="canonical" href="https://www.example.com/b">',
				),
				page,
			).status,
		).toBe("fail");
		expect(canonicalCheck(head('<link rel="canonical" href="javascript:alert(1)">'), page).details.issue).toBe(
			"invalid",
		);
	});
});

describe("hreflang", () => {
	const fr = '<link rel="alternate" hreflang="fr" href="https://www.example.com/">';
	const en = '<link rel="alternate" hreflang="en-GB" href="https://www.example.com/en">';

	it("passes a one-language site with none", () => {
		expect(hreflangCheck(head(""), page)).toMatchObject({ status: "pass", details: { count: 0 } });
	});

	it("passes a valid set that lists the page itself", () => {
		const result = hreflangCheck(
			head(fr + en + '<link rel="alternate" hreflang="x-default" href="https://www.example.com/">'),
			page,
		);
		expect(result).toMatchObject({ status: "pass", details: { selfListed: true, xDefault: true } });
	});

	it("warns when the page does not list itself", () => {
		expect(hreflangCheck(head(en), page)).toMatchObject({ status: "warn", details: { selfListed: false } });
	});

	it("fails on invalid codes or relative addresses", () => {
		expect(
			hreflangCheck(head(`${fr}<link rel="alternate" hreflang="english" href="https://www.example.com/en">`), page)
				.details.invalid,
		).toEqual(["english"]);
		expect(hreflangCheck(head(`${fr}<link rel="alternate" hreflang="en" href="/en">`), page).status).toBe("fail");
	});
});

describe("internal links", () => {
	const html = `<a href="/tarifs">a</a><a href="https://example.com/tarifs#faq">dup</a><a href="https://www.example.com/">self</a>
		<a href="https://autre.com/x">out</a><a href="mailto:a@b.c">m</a><a href="/doc.pdf">pdf</a><a href='/contact?x=1'>c</a><a href="#top">t</a>`;

	it("keeps distinct pages of the same site only", () => {
		expect(internalLinks(html, page)).toEqual([
			"https://www.example.com/tarifs",
			"https://www.example.com/contact?x=1",
		]);
		expect(internalLinks(html, page, 1)).toHaveLength(1);
	});

	it("counts 4xx, 5xx and unreachable pages as broken", () => {
		expect(brokenLinksCheck([{ url: "a", status: 200 }]).status).toBe("pass");
		const some = brokenLinksCheck([
			...Array.from({ length: 12 }, (_, i) => ({ url: `ok${i}`, status: 200 })),
			{ url: "https://x/404", status: 404 },
		]);
		expect(some).toMatchObject({ status: "warn", details: { checked: 13, broken: ["404 https://x/404"] } });
		expect(
			brokenLinksCheck([
				{ url: "a", status: 0 },
				{ url: "b", status: 500 },
				{ url: "c", status: 410 },
			]).status,
		).toBe("fail");
		expect(brokenLinksCheck([{ url: "a", status: 0 }]).status).toBe("fail");
	});
});

const psi = {
	loadingExperience: {
		overall_category: "AVERAGE",
		metrics: {
			LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2900, category: "AVERAGE" },
			INTERACTION_TO_NEXT_PAINT: { percentile: 180, category: "FAST" },
			CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 5, category: "FAST" },
		},
	},
	lighthouseResult: {
		categories: { performance: { score: 0.62 } },
		audits: {
			"largest-contentful-paint": { numericValue: 3412.7 },
			"cumulative-layout-shift": { numericValue: 0.0512 },
			"total-blocking-time": { numericValue: 410.2 },
		},
	},
};

describe("page speed", () => {
	it("reads real-user data first, with CLS back to its usual scale", () => {
		const speed = parsePageSpeed(psi);
		expect(speed).toMatchObject({ score: 62, field: { source: "page", lcpMs: 2900, inpMs: 180, cls: 0.05 } });
		expect(pageSpeedCheck(speed as never)).toMatchObject({
			status: "warn",
			details: { overall: "AVERAGE", source: "page" },
		});
	});

	it("falls back to the site's data, then to the lab score", () => {
		const origin = parsePageSpeed({
			...psi,
			loadingExperience: { metrics: {} },
			originLoadingExperience: psi.loadingExperience,
		});
		expect(origin?.field?.source).toBe("origin");
		const lab = parsePageSpeed({ lighthouseResult: { categories: { performance: { score: 0.93 } }, audits: {} } });
		expect(pageSpeedCheck(lab as never)).toMatchObject({ status: "pass", details: { source: "lab", score: 93 } });
		const slow = parsePageSpeed({ lighthouseResult: { categories: { performance: { score: 0.31 } } } });
		expect(pageSpeedCheck(slow as never).status).toBe("fail");
		expect(parsePageSpeed({})).toBeNull();
		expect(parsePageSpeed("nope")).toBeNull();
	});

	it("asks for the mobile score with the key, and stays out without one", async () => {
		const calls: string[] = [];
		const fetcher = (async (url: string) => {
			calls.push(url);
			return new Response(JSON.stringify(psi), { status: 200 });
		}) as unknown as typeof fetch;
		expect(await fetchPageSpeed(page, undefined, fetcher)).toBeNull();
		expect(calls).toHaveLength(0);
		expect((await fetchPageSpeed(page, "k", fetcher))?.score).toBe(62);
		expect(calls[0]?.startsWith(`${PAGESPEED_ENDPOINT}?`)).toBe(true);
		expect(new URL(calls[0] ?? "").searchParams.get("strategy")).toBe("mobile");
		const refused = (async () => new Response("{}", { status: 429 })) as unknown as typeof fetch;
		expect(await fetchPageSpeed(page, "k", refused)).toBeNull();
	});
});
