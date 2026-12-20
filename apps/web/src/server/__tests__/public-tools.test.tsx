import { runWithLocale } from "@workspace/i18n/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CaptchaField } from "@/marketing/tools/captcha-field";
import {
	FORM_MAX_BYTES,
	handleToolPost,
	OUTCOME_MAX_BYTES,
	OutcomeStore,
	postedOutcome,
	QUOTE_FORM,
	readOutcome,
	type ToolForm,
	type ToolKind,
	type ToolOutcome,
} from "../public-tools";
import { VisitorError } from "../visitor-error";

const SEE_OTHER = 303;
const FORBIDDEN = 403;
const UNSUPPORTED = 415;
const TOO_LARGE = 413;
const BAD_REQUEST = 400;
const CHUNK = 4096;
const UNPROCESSABLE = 422;
const OK = 200;
const PER_CLIENT = 3;
const SITE = "https://www.mentazia.com";
const URL_MIN = 3;
const SCORE = 80;
// Where a successful post lands: matches "/audit?r=Qm9uam91ci1tb25kZS0xMjM0#audit-result", rejects "/audit#audit-result".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2Faudit%5C%3Fr%3D%5B%5Cw-%5D%7B20%2C%7D%23audit-result%24&flags=&testString=%2Faudit%3Fr%3DQm9uam91ci1tb25kZS0xMjM0%23audit-result%0A%2Faudit%23audit-result
const RESULT_LOCATION = /^\/audit\?r=[\w-]{20,}#audit-result$/;

const fresh = () => new OutcomeStore({ perClient: PER_CLIENT });

function post(fields: Record<string, string | string[]>, headers: Record<string, string> = {}) {
	const body = new URLSearchParams(
		Object.entries(fields).flatMap(([name, value]) =>
			(Array.isArray(value) ? value : [value]).map((one) => [name, one]),
		),
	);
	return new Request(`${SITE}/audit`, {
		method: "POST",
		body,
		headers: {
			"content-type": "application/x-www-form-urlencoded",
			origin: SITE,
			"x-forwarded-for": "203.0.113.7",
			...headers,
		},
	});
}

function auditLike(run: ToolForm<{ url: string; email: string }>["run"]): ToolForm<{ url: string; email: string }> {
	return {
		kind: "audit",
		schema: z.object({ url: z.string().min(URL_MIN), email: z.string().email() }),
		fields: { url: 300, email: 254 },
		kept: ["url"],
		run,
		fallback: () => "L’audit a échoué.",
	};
}

/** Stands for the route's own rendering: records the outcome the page's loader would show. */
function pageRenderer(kind: ToolKind = "audit") {
	const drawn: (ToolOutcome | null)[] = [];
	const render = async () => {
		drawn.push(postedOutcome(kind));
		return { response: new Response("<html><body>page</body></html>", { headers: { "content-type": "text/html" } }) };
	};
	return { drawn, render };
}

const OPTIONS = { page: "/audit", resultAnchor: "audit-result", render: pageRenderer().render };

function tokenOf(response: Response): string {
	const location = new URL(response.headers.get("location") ?? "", SITE);
	return location.searchParams.get("r") ?? "";
}

describe("public tool forms", () => {
	it("run the request and send the visitor back to the page's result, readable with its token", async () => {
		const store = fresh();
		const seen: string[] = [];
		const form = auditLike(async (data, clientKey) => {
			seen.push(`${data.url}|${clientKey}`);
			return { score: SCORE };
		});
		const response = await handleToolPost(post({ url: "acme.example", email: "a@acme.example" }), form, {
			...OPTIONS,
			store,
		});
		expect(response.status).toBe(SEE_OTHER);
		expect(response.headers.get("location")).toMatch(RESULT_LOCATION);
		expect(response.headers.get("cache-control")).toBe("no-store");
		const outcome = readOutcome("audit", tokenOf(response), store);
		expect(outcome).toMatchObject({ result: { score: SCORE }, values: { url: "acme.example" } });
		expect(outcome?.values).not.toHaveProperty("email");
		expect(seen).toEqual(["acme.example|203.0.113.7"]);
		expect(readOutcome("ai-check", tokenOf(response), store)).toBeNull();
		expect(readOutcome("audit", "../../etc", store)).toBeNull();
	});

	it("draw the page at once with what the visitor typed when the input is invalid, keeping nothing", async () => {
		const store = fresh();
		const page = pageRenderer();
		let runs = 0;
		const form = auditLike(async () => {
			runs++;
			return {};
		});
		const response = await runWithLocale("fr", () =>
			handleToolPost(post({ url: "acme.example", email: "pas-un-email" }), form, {
				...OPTIONS,
				render: page.render,
				store,
			}),
		);
		expect(response.status).toBe(UNPROCESSABLE);
		expect(response.headers.get("location")).toBeNull();
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.text()).toContain("page");
		const [outcome] = page.drawn;
		expect(outcome?.error?.field).toBe("email");
		expect(outcome?.error?.message).toContain("adresse e-mail");
		expect(outcome?.values).toEqual({ url: "acme.example", email: "pas-un-email" });
		expect(runs).toBe(0);
		expect(postedOutcome("audit")).toBeNull();
	});

	it("show the server's own message when the request fails (a rate limit), without keeping it", async () => {
		const store = fresh();
		const page = pageRenderer();
		const form = auditLike(async () => {
			throw new VisitorError("Vous avez atteint la limite d’audits gratuits pour cette heure.", VisitorError.TOO_MANY);
		});
		const response = await handleToolPost(post({ url: "acme.example", email: "a@acme.example" }), form, {
			...OPTIONS,
			render: page.render,
			store,
		});
		expect(response.status).toBe(VisitorError.TOO_MANY);
		expect(page.drawn[0]?.error?.message).toContain("limite");
	});

	it("show back no more of a field than it accepts", async () => {
		const page = pageRenderer();
		const long = "x".repeat(FORM_MAX_BYTES / 2);
		await handleToolPost(
			post({ url: long, email: long }),
			auditLike(async () => ({})),
			{
				...OPTIONS,
				render: page.render,
			},
		);
		const values = page.drawn[0]?.values ?? {};
		expect(String(values.url).length).toBeLessThanOrEqual(300);
		expect(String(values.email).length).toBeLessThanOrEqual(254);
	});

	it("keep at most a few results per visitor address, so one address cannot push out everyone else's", async () => {
		const store = fresh();
		const form = auditLike(async () => ({ score: SCORE }));
		const other = await handleToolPost(
			post({ url: "b.example", email: "b@b.example" }, { "x-forwarded-for": "198.51.100.9" }),
			form,
			{ ...OPTIONS, store },
		);
		const tokens: string[] = [];
		for (let i = 0; i < PER_CLIENT + 2; i++) {
			tokens.push(
				tokenOf(await handleToolPost(post({ url: "a.example", email: "a@a.example" }), form, { ...OPTIONS, store })),
			);
		}
		const kept = tokens.filter((token) => readOutcome("audit", token, store));
		expect(kept).toEqual(tokens.slice(-PER_CLIENT));
		expect(readOutcome("audit", tokenOf(other), store)).not.toBeNull();
	});

	it("show a result too large to keep at once instead of keeping it", async () => {
		const store = fresh();
		const page = pageRenderer();
		const huge = { text: "y".repeat(OUTCOME_MAX_BYTES) };
		const response = await handleToolPost(
			post({ url: "a.example", email: "a@a.example" }),
			auditLike(async () => huge),
			{ ...OPTIONS, render: page.render, store },
		);
		expect(response.status).toBe(OK);
		expect(page.drawn[0]?.result).toEqual(huge);
	});

	it("refuse a form sent from another site, or anything that is not a form", async () => {
		const form = auditLike(async () => ({}));
		const crossSite = post({ url: "a.example", email: "a@a.example" }, { origin: "https://evil.example" });
		expect((await handleToolPost(crossSite, form, OPTIONS)).status).toBe(FORBIDDEN);
		const json = new Request(`${SITE}/audit`, {
			method: "POST",
			body: "{}",
			headers: { "content-type": "application/json", origin: SITE },
		});
		expect((await handleToolPost(json, form, OPTIONS)).status).toBe(UNSUPPORTED);
	});

	it("never show the honeypot back, and keep the boxes the visitor ticked", async () => {
		const page = pageRenderer("quote");
		await runWithLocale("fr", () =>
			handleToolPost(
				post({ offer: "growth", contactName: "A", company: "Acme", interests: ["page", "press"], hp: "bot" }),
				QUOTE_FORM,
				{ page: "/accompagnement-geo", resultAnchor: "devis", render: page.render },
			),
		);
		const [outcome] = page.drawn;
		expect(outcome?.values.interests).toEqual(["page", "press"]);
		expect(outcome?.values).not.toHaveProperty("hp");
		expect(outcome?.error?.field).toBe("contactName");
	});

	it("refuse a body larger than any real form before reading it, declared or streamed, and multipart bodies", async () => {
		let runs = 0;
		const form = auditLike(async () => {
			runs++;
			return {};
		});
		const declared = post({ url: "a.example", email: "a@a.example" }, { "content-length": String(FORM_MAX_BYTES + 1) });
		expect((await handleToolPost(declared, form, OPTIONS)).status).toBe(TOO_LARGE);
		let pulled = 0;
		const endless = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++;
				controller.enqueue(new TextEncoder().encode("url=".padEnd(CHUNK, "a")));
			},
		});
		const streamed = new Request(`${SITE}/audit`, {
			method: "POST",
			body: endless,
			duplex: "half",
			headers: { "content-type": "application/x-www-form-urlencoded", origin: SITE },
		} as RequestInit);
		expect((await handleToolPost(streamed, form, OPTIONS)).status).toBe(TOO_LARGE);
		expect(pulled).toBeLessThan(FORM_MAX_BYTES / CHUNK + 3);
		const multipart = new FormData();
		multipart.set("url", "a.example");
		const upload = new Request(`${SITE}/audit`, { method: "POST", body: multipart, headers: { origin: SITE } });
		expect((await handleToolPost(upload, form, OPTIONS)).status).toBe(UNSUPPORTED);
		expect(runs).toBe(0);
	});

	it("run nothing until the anti-robot check passes, when the form asks for it", async () => {
		let runs = 0;
		const form = { ...auditLike(async () => ({ runs: ++runs })), captcha: true };
		const page = pageRenderer();
		const tokens: (string | null)[] = [];
		const checkCaptcha = async (token: string | null) => {
			tokens.push(token);
			return token === "solved";
		};
		const refused = await runWithLocale("fr", () =>
			handleToolPost(post({ url: "a.example", email: "a@a.example" }), form, {
				...OPTIONS,
				render: page.render,
				checkCaptcha,
			}),
		);
		expect(refused.status).toBe(UNPROCESSABLE);
		expect(page.drawn[0]?.error?.message).toContain("anti-robot");
		expect(runs).toBe(0);
		const passed = await handleToolPost(
			post({ url: "a.example", email: "a@a.example", "cf-turnstile-response": "solved" }),
			form,
			{ ...OPTIONS, store: fresh(), checkCaptcha },
		);
		expect(passed.status).toBe(SEE_OTHER);
		expect(tokens).toEqual([null, "solved"]);
		expect(runs).toBe(1);
	});

	it("show Cloudflare's widget, which needs no React, only when a site key is configured", () => {
		expect(renderToStaticMarkup(<CaptchaField siteKey={null} />)).toBe("");
		expect(renderToStaticMarkup(<CaptchaField siteKey={'x"><script>'} />)).toBe("");
		const html = runWithLocale("en", () => renderToStaticMarkup(<CaptchaField siteKey="0x4AAAAAAA" />));
		expect(html).toContain('class="cf-turnstile" data-sitekey="0x4AAAAAAA" data-language="en"');
		expect(html).toContain('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>');
		expect(html).toContain("<noscript>");
	});

	it("keep no personal detail with a sent quote, only that it was sent", async () => {
		const store = fresh();
		const form = { ...QUOTE_FORM, captcha: false, run: async () => ({ ok: true as const, confirmed: true }) };
		const response = await handleToolPost(
			post({
				offer: "growth",
				contactName: "Awa Diallo",
				company: "Acme",
				contactEmail: "awa@acme.example",
				contactPhone: "+225 01 02 03 04",
				message: "Notre projet",
			}),
			form,
			{ page: "/accompagnement-geo", resultAnchor: "devis", render: pageRenderer("quote").render, store },
		);
		const outcome = readOutcome("quote", tokenOf(response), store);
		expect(outcome).toEqual({ kind: "quote", values: {}, result: { ok: true, confirmed: true } });
	});

	it("refuse a post another site made, judged by its full origin, then Sec-Fetch-Site or Referer", async () => {
		const form = auditLike(async () => ({}));
		const options = { ...OPTIONS, store: fresh() };
		const fields = { url: "a.example", email: "a@a.example" };
		const status = async (headers: Record<string, string>, url = `${SITE}/audit`) => {
			const request = post(fields, headers);
			return (await handleToolPost(new Request(url, request), form, options)).status;
		};
		expect(await status({ origin: "http://www.mentazia.com" })).toBe(FORBIDDEN);
		expect(await status({ origin: "null" })).toBe(FORBIDDEN);
		expect(await status({ origin: "", "sec-fetch-site": "cross-site" })).toBe(FORBIDDEN);
		expect(await status({ origin: "", "sec-fetch-site": "same-site" })).toBe(FORBIDDEN);
		expect(await status({ origin: "", referer: "https://evil.example/page" })).toBe(FORBIDDEN);
		expect(await status({ origin: "", referer: `${SITE}/audit` })).toBe(SEE_OTHER);
		expect(await status({ origin: "", "sec-fetch-site": "same-origin" })).toBe(SEE_OTHER);
		// Behind the proxy the server sees http; the browser's origin is https.
		expect(await status({ "x-forwarded-proto": "https" }, "http://www.mentazia.com/audit")).toBe(SEE_OTHER);
		expect(await status({}, "http://www.mentazia.com/audit")).toBe(FORBIDDEN);
	});

	it("answer 400, not 500, when the body cannot be read", async () => {
		const broken = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.error(new Error("connection reset"));
			},
		});
		const request = new Request(`${SITE}/audit`, {
			method: "POST",
			body: broken,
			duplex: "half",
			headers: { "content-type": "application/x-www-form-urlencoded", origin: SITE },
		} as RequestInit);
		expect(
			(
				await handleToolPost(
					request,
					auditLike(async () => ({})),
					OPTIONS,
				)
			).status,
		).toBe(BAD_REQUEST);
	});
});
