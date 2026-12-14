import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TtlCache } from "@/marketing/lru";
import { FORM_MAX_BYTES, handleToolPost, QUOTE_FORM, readOutcome, type ToolForm, type ToolOutcome } from "../public-tools";

const SEE_OTHER = 303;
const FORBIDDEN = 403;
const UNSUPPORTED = 415;
const TOO_LARGE = 413;
const CHUNK = 4096;
const KEPT_MS = 60_000;
const KEPT = 20;
const SITE = "https://www.mentazia.com";
const URL_MIN = 3;
const SCORE = 80;
// Where a successful post lands: matches "/audit?r=Qm9uam91ci1tb25kZS0xMjM0#audit-result", rejects "/audit#audit-result".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2Faudit%5C%3Fr%3D%5B%5Cw-%5D%7B20%2C%7D%23audit-result%24&flags=&testString=%2Faudit%3Fr%3DQm9uam91ci1tb25kZS0xMjM0%23audit-result%0A%2Faudit%23audit-result
const RESULT_LOCATION = /^\/audit\?r=[\w-]{20,}#audit-result$/;
// Where a failed post lands: matches "/audit?r=abc#audit-error", rejects "/audit?r=abc#audit-result".
// https://regex101.com/?flavor=javascript&regex=%23audit-error%24&flags=&testString=%2Faudit%3Fr%3Dabc%23audit-error%0A%2Faudit%3Fr%3Dabc%23audit-result
const ERROR_LOCATION = /#audit-error$/;

const fresh = () => new TtlCache<ToolOutcome>({ max: KEPT, ttlMs: KEPT_MS });

function post(fields: Record<string, string | string[]>, headers: Record<string, string> = {}) {
	const body = new URLSearchParams(
		Object.entries(fields).flatMap(([name, value]) =>
			(Array.isArray(value) ? value : [value]).map((one) => [name, one]),
		),
	);
	return new Request(`${SITE}/audit`, {
		method: "POST",
		body,
		headers: { "content-type": "application/x-www-form-urlencoded", origin: SITE, ...headers },
	});
}

function auditLike(run: ToolForm<{ url: string; email: string }>["run"]): ToolForm<{ url: string; email: string }> {
	return {
		kind: "audit",
		schema: z.object({ url: z.string().min(URL_MIN), email: z.string().email() }),
		fields: ["url", "email"],
		run,
		fallback: () => "L’audit a échoué.",
	};
}

const OPTIONS = { page: "/audit", resultAnchor: "audit-result", errorAnchor: "audit-error" };

function tokenOf(response: Response): string {
	const location = new URL(response.headers.get("location") ?? "", SITE);
	return location.searchParams.get("r") ?? "";
}

describe("public tool forms", () => {
	it("run the request and send the visitor back to the page's result, readable once with its token", async () => {
		const cache = fresh();
		const seen: string[] = [];
		const form = auditLike(async (data, clientKey) => {
			seen.push(`${data.url}|${clientKey}`);
			return { score: SCORE };
		});
		const response = await handleToolPost(post({ url: "acme.example", email: "a@acme.example" }), form, {
			...OPTIONS,
			cache,
		});
		expect(response.status).toBe(SEE_OTHER);
		expect(response.headers.get("location")).toMatch(RESULT_LOCATION);
		expect(response.headers.get("cache-control")).toBe("no-store");
		const outcome = readOutcome("audit", tokenOf(response), cache);
		expect(outcome).toMatchObject({ result: { score: SCORE }, values: { url: "acme.example" } });
		expect(seen).toHaveLength(1);
		expect(readOutcome("ai-check", tokenOf(response), cache)).toBeNull();
		expect(readOutcome("audit", "../../etc", cache)).toBeNull();
	});

	it("keep what the visitor typed and name the field to fix when the input is invalid, without running", async () => {
		const cache = fresh();
		let runs = 0;
		const form = auditLike(async () => {
			runs++;
			return {};
		});
		const response = await runWithLocale("fr", () =>
			handleToolPost(post({ url: "acme.example", email: "pas-un-email" }), form, { ...OPTIONS, cache }),
		);
		expect(response.headers.get("location")).toMatch(ERROR_LOCATION);
		const outcome = readOutcome("audit", tokenOf(response), cache);
		expect(outcome?.error?.field).toBe("email");
		expect(outcome?.error?.message).toContain("adresse e-mail");
		expect(outcome?.values).toEqual({ url: "acme.example", email: "pas-un-email" });
		expect(runs).toBe(0);
	});

	it("show the server's own message when the request fails (a rate limit)", async () => {
		const cache = fresh();
		const form = auditLike(async () => {
			throw new Error("Vous avez atteint la limite d’audits gratuits pour cette heure.");
		});
		const response = await handleToolPost(post({ url: "acme.example", email: "a@acme.example" }), form, {
			...OPTIONS,
			cache,
		});
		expect(readOutcome("audit", tokenOf(response), cache)?.error?.message).toContain("limite");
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
		const cache = fresh();
		const response = await runWithLocale("fr", () =>
			handleToolPost(
				post({ offer: "growth", contactName: "A", company: "Acme", interests: ["page", "press"], hp: "bot" }),
				QUOTE_FORM,
				{ page: "/accompagnement-geo", resultAnchor: "devis", errorAnchor: "q-error", cache },
			),
		);
		const outcome = readOutcome("quote", tokenOf(response), cache);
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
});
