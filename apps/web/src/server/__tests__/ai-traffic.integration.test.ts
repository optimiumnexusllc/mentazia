import { generateKeyPairSync } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { aiCrawlerDaily, aiGa4Daily, aiTrafficEvents } from "@workspace/lib/db/schema-ai-bots";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SITE = "https://acme.example";
const GPTBOT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.4; +https://openai.com/gptbot";
const PERPLEXITY_USER = "Mozilla/5.0 (compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)";
const OPENAI_IP = "20.171.206.12";
const OTHER_IP = "203.0.113.99";

// Perplexity's list can't be read here: its fetcher stays "unverified".
vi.stubGlobal(
	"fetch",
	vi.fn(async (url: string) =>
		String(url).startsWith("https://openai.com/")
			? Response.json({ prefixes: [{ ipv4Prefix: "20.171.206.0/24" }] })
			: new Response("{}", { status: 404 }),
	),
);

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const { handleEvents, handleLogs } = await import("@/server/ai-collect");
const bots = await import("@workspace/lib/ai-bots");

let brandId: string;
let key: string;
let siteId: string;
const now = new Date();
const today = now.toISOString().slice(0, 10);
const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();

function post(path: string, body: string, headers: Record<string, string> = {}) {
	return new Request(`http://localhost${path}`, {
		method: "POST",
		body,
		headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.10", ...headers },
	});
}

const batch = () =>
	JSON.stringify({
		events: [
			{ type: "crawl", ts: at(30), ua: GPTBOT, ip: OPENAI_IP, url: `${SITE}/tarifs`, status: 200, bytes: 4000 },
			{ type: "crawl", ts: at(29), ua: GPTBOT, ip: OTHER_IP, url: `${SITE}/tarifs`, status: 200, bytes: 4000 },
			{ type: "crawl", ts: at(28), ua: PERPLEXITY_USER, ip: OTHER_IP, url: "/ancienne-page", status: 404 },
			{ type: "visit", ts: at(20), referrer: "https://chatgpt.com/", url: `${SITE}/offre`, visitId: "visit-1" },
			{ type: "conversion", ts: at(10), visitId: "visit-1", name: "purchase", value: 49, currency: "EUR" },
		],
	});

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme", website: SITE });
	key = (await bots.rotateCollectKey(brandId)).key;
	siteId = (await bots.collectSettings(brandId)).siteId;
});

afterAll(async () => {
	vi.unstubAllGlobals();
	await deleteBrand(brandId);
});

describe("AI traffic collection", () => {
	it("refuses a missing or unknown key", async () => {
		expect((await handleEvents(post("/api/collect/v1/events", batch()))).status).toBe(401);
		const wrong = await handleEvents(
			post("/api/collect/v1/events", batch(), { authorization: `Bearer ${bots.generateCollectKey()}` }),
		);
		expect(wrong.status).toBe(401);
		expect(wrong.headers.get("access-control-allow-origin")).toBe("*");
	});

	it("stores a batch once, however many times it is sent", async () => {
		const first = await handleEvents(post("/api/collect/v1/events", batch(), { authorization: `Bearer ${key}` }));
		expect(first.status).toBe(202);
		expect(await first.json()).toMatchObject({ accepted: 5, duplicates: 0 });
		const again = await handleEvents(post("/api/collect/v1/events", batch(), { "x-mentazia-key": key }));
		expect(await again.json()).toMatchObject({ accepted: 0, duplicates: 5 });
	});

	it("keeps no IP address", async () => {
		const rows = await db.select().from(aiTrafficEvents).where(eq(aiTrafficEvents.brandId, brandId));
		expect(JSON.stringify(rows)).not.toContain(OPENAI_IP);
		expect(JSON.stringify(rows)).not.toContain(OTHER_IP);
		expect(
			rows
				.filter((r) => r.type === "crawl")
				.map((r) => r.verification)
				.sort(),
		).toEqual(["spoofed", "unverified", "verified"]);
	});

	it("lets the browser script report visits for its own site, never crawler traffic", async () => {
		const visit = { type: "visit", referrer: "https://www.perplexity.ai", url: "/blog", visitId: "visit-2" };
		const crawl = { type: "crawl", ua: GPTBOT, url: "/", status: 200 };
		const fromSite = await handleEvents(
			post("/api/collect/v1/events", JSON.stringify({ site: siteId, events: [visit, crawl] }), {
				"content-type": "text/plain",
				origin: "https://www.acme.example",
			}),
		);
		expect(await fromSite.json()).toMatchObject({ accepted: 1, rejected: { invalid: 1 } });
		const elsewhere = await handleEvents(
			post("/api/collect/v1/events", JSON.stringify({ site: siteId, events: [visit] }), {
				origin: "https://evil.example",
			}),
		);
		expect(elsewhere.status).toBe(403);
	});

	it("reads an uploaded access log, idempotently", async () => {
		const stamp = now.toUTCString().split(" ");
		const time = `${stamp[1]}/${stamp[2]}/${stamp[3]}:${stamp[4]} +0000`;
		const log = [
			`${OPENAI_IP} - - [${time}] "GET /guide HTTP/1.1" 200 900 "-" "${GPTBOT}"`,
			`198.51.100.5 - - [${time}] "GET /guide HTTP/1.1" 200 900 "-" "Mozilla/5.0 Chrome/131"`,
			`198.51.100.6 - - [${time}] "GET /offre?utm_source=chatgpt.com HTTP/1.1" 200 900 "-" "Mozilla/5.0 Chrome/131"`,
		].join("\n");
		const sent = await handleLogs(post("/api/collect/v1/logs", log, { authorization: `Bearer ${key}` }));
		expect(sent.status).toBe(202);
		expect(await sent.json()).toMatchObject({ lines: 3, recognized: 2, accepted: 2 });
		const resent = await handleLogs(post("/api/collect/v1/logs", log, { authorization: `Bearer ${key}` }));
		expect(await resent.json()).toMatchObject({ accepted: 0, duplicates: 2 });
	});

	it("shows daily totals: crawlers, errors, AI visits and attributed conversions", async () => {
		const view = await bots.liveView(brandId, { days: 7 });
		expect(view.to).toBe(today);
		expect(view.totals).toMatchObject({ crawlerHits: 3, verifiedHits: 2, spoofedHits: 1, errorHits: 1, visits: 3 });
		expect(view.crawlers.find((c) => c.id === "gptbot")).toMatchObject({ hits: 2, verified: 2, spoofed: 1 });
		expect(view.errorPages).toEqual([{ path: "/ancienne-page", status: 404, hits: 1 }]);
		expect(view.topPages.map((p) => p.path)).toEqual(["/guide", "/tarifs"]);
		expect(view.assistants.find((a) => a.id === "chatgpt")).toMatchObject({
			visits: 2,
			conversions: 1,
			values: [{ currency: "EUR", amount: 49 }],
		});
		expect(view.crawlerDays.at(-1)).toMatchObject({ day: today, training: 2, live: 1 });
	});

	it("drops raw events after 30 days and keeps the daily totals", async () => {
		const later = new Date(now.getTime() + 31 * 86_400_000);
		expect(await bots.purgeRawEvents(later)).toBeGreaterThanOrEqual(8);
		expect(await db.select().from(aiTrafficEvents).where(eq(aiTrafficEvents.brandId, brandId))).toHaveLength(0);
		expect((await db.select().from(aiCrawlerDaily).where(eq(aiCrawlerDaily.brandId, brandId))).length).toBeGreaterThan(
			0,
		);
	});

	it("refuses the old key once a new one is made", async () => {
		const fresh = await bots.rotateCollectKey(brandId);
		expect(
			(await handleEvents(post("/api/collect/v1/events", batch(), { authorization: `Bearer ${key}` }))).status,
		).toBe(401);
		expect(
			(await handleEvents(post("/api/collect/v1/events", batch(), { authorization: `Bearer ${fresh.key}` }))).status,
		).toBe(202);
	});

	it("stores GA4 sessions by AI source", async () => {
		const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
		const account = {
			clientEmail: "m@p.iam.gserviceaccount.com",
			privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
		};
		const yyyymmdd = today.replaceAll("-", "");
		const { siteVerification, verifySite } = await import("@workspace/lib/search-engines/site-ownership");
		const { token } = await siteVerification(brandId);
		await verifySite(brandId, {
			resolveTxt: async () => [[`mentazia-site-verification=${token}`]],
			fetchPage: async () => null,
		});
		const fetcher = (async (url: string | URL) =>
			String(url).includes("oauth2")
				? Response.json({ access_token: "tok", expires_in: 3600 })
				: String(url).includes("analyticsadmin")
					? Response.json({ dataStreams: [{ type: "WEB_DATA_STREAM", webStreamData: { defaultUri: SITE } }] })
					: Response.json({
							rows: [
								{
									dimensionValues: [{ value: yyyymmdd }, { value: "chatgpt.com" }],
									metricValues: [{ value: "7" }, { value: "1" }, { value: "20" }],
								},
							],
						})) as typeof fetch;
		await bots.setGa4Property(brandId, "123456789");
		expect(await bots.syncGa4(brandId, account, { fetcher })).toEqual({ ok: true, days: 1 });
		expect(await db.select().from(aiGa4Daily).where(eq(aiGa4Daily.brandId, brandId))).toHaveLength(1);
		const view = await bots.liveView(brandId, { days: 7 });
		expect(view.ga4).toEqual([{ id: "chatgpt", label: "ChatGPT", sessions: 7, keyEvents: 1, revenue: 20 }]);
	});
});

describe("AI traffic collection abuse", () => {
	let otherBrand: string;
	let otherKey: string;
	let otherSite: string;
	const fromBrowser = (events: unknown[], headers: Record<string, string> = {}) =>
		post("/api/collect/v1/events", JSON.stringify({ site: otherSite, events }), {
			"content-type": "text/plain",
			origin: "https://www.shop.example",
			...headers,
		});

	beforeAll(async () => {
		otherBrand = await createBrand({ name: "Shop", website: "https://shop.example" });
		otherKey = (await bots.rotateCollectKey(otherBrand)).key;
		otherSite = (await bots.collectSettings(otherBrand)).siteId;
	});

	afterAll(async () => {
		await deleteBrand(otherBrand);
	});

	it("limits a guesser by the address our proxy saw, whatever forwarding headers it forges", async () => {
		const statuses: number[] = [];
		for (let i = 0; i < 25; i++) {
			const response = await handleEvents(
				post("/api/collect/v1/events", batch(), {
					"x-forwarded-for": `10.0.${i}.1, 198.51.100.66`,
					"cf-connecting-ip": `10.1.${i}.1`,
				}),
			);
			statuses.push(response.status);
		}
		expect(statuses.slice(0, 20).every((status) => status === 401)).toBe(true);
		expect(statuses.at(-1)).toBe(429);
	});

	it("refuses the public site id without an Origin", async () => {
		const visit = { type: "visit", referrer: "https://chatgpt.com/", url: "/", visitId: "no-origin" };
		const request = post("/api/collect/v1/events", JSON.stringify({ site: otherSite, events: [visit] }));
		expect((await handleEvents(request)).status).toBe(403);
	});

	it("counts a browser conversion once per visit and refuses an inflated value", async () => {
		const visit = { type: "visit", referrer: "https://chatgpt.com/", url: "/offre", visitId: "buyer-1" };
		const sale = { type: "conversion", visitId: "buyer-1", name: "purchase", value: 30, currency: "EUR" };
		await handleEvents(fromBrowser([visit]));
		const first = await handleEvents(
			fromBrowser([
				{ ...sale, id: "c:1" },
				{ ...sale, id: "c:2" },
			]),
		);
		expect(await first.json()).toMatchObject({ accepted: 1, duplicates: 1 });
		const forged = await handleEvents(fromBrowser([{ ...sale, name: "upsell", value: 1e9 }]));
		expect(await forged.json()).toMatchObject({ accepted: 0, rejected: { invalid: 1 } });
		const view = await bots.liveView(otherBrand, { days: 7 });
		expect(view.assistants.find((a) => a.id === "chatgpt")).toMatchObject({
			conversions: 1,
			values: [{ currency: "EUR", amount: 30 }],
		});
	});

	it("refuses a server event that has neither id nor ts, with a clear message", async () => {
		const { ts: _ts, ...unkeyed } = JSON.parse(batch()).events[0];
		const response = await handleEvents(
			post("/api/collect/v1/events", JSON.stringify({ events: [unkeyed] }), { authorization: `Bearer ${otherKey}` }),
		);
		expect(await response.json()).toMatchObject({ accepted: 0, rejected: { unkeyed: 1 }, message: expect.any(String) });
	});

	it("keeps the server budget when the browser budget is used up", async () => {
		const visits = Array.from({ length: 10 }, (_, i) => ({
			type: "visit",
			referrer: "https://chatgpt.com/",
			url: "/",
			visitId: `flood-${i}`,
		}));
		let status = 202;
		for (let i = 0; i < 250 && status !== 429; i++) {
			status = (await handleEvents(fromBrowser(visits, { "x-forwarded-for": `198.51.${i % 250}.20` }))).status;
		}
		expect(status).toBe(429);
		const server = await handleEvents(
			post("/api/collect/v1/events", batch(), {
				authorization: `Bearer ${otherKey}`,
				"x-forwarded-for": "198.51.100.99",
			}),
		);
		expect(server.status).toBe(202);
	});

	it("refuses a browser batch larger than the script ever sends", async () => {
		const visits = Array.from({ length: 11 }, (_, i) => ({ type: "visit", url: "/", visitId: `big-${i}` }));
		expect((await handleEvents(fromBrowser(visits, { "x-forwarded-for": "198.51.100.98" }))).status).toBe(400);
	});
});
