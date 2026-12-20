import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brandPageIndex } from "@workspace/lib/db/schema";
import { aiBotAlerts, aiCollectSettings, aiCrawlerDaily, aiTrafficEvents } from "@workspace/lib/db/schema-ai-bots";
import { parseRobots } from "@workspace/lib/site-audit";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SITE = "https://agents.example";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0 Safari/537.36";
const SEARCHBOT = "Mozilla/5.0 (compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot)";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const MINUTE_MS = 60_000;
const MS_PER_S = 1_000;
const SIGNATURE_LIFETIME_S = 60;
const HOUR_MINUTES = 60;
const THREE_DAYS_MINUTES = 3 * 24 * HOUR_MINUTES;
const WEEK = 7;
const HTTP = { ok: 200, noContent: 204, forbidden: 403, notFound: 404 };
const AGENT_MS = 120;
const SEARCHBOT_MS = 15;
const MINUTES_AGO = { forged: 5, blocked: 4, signed: 6 };
const jwk = publicKey.export({ format: "jwk" });

vi.stubGlobal(
	"fetch",
	vi.fn(async (url: string) => {
		if (String(url).startsWith("https://chatgpt.com/.well-known/")) return Response.json({ keys: [jwk] });
		if (String(url).startsWith("https://openai.com/"))
			return Response.json({ prefixes: [{ ipv4Prefix: "20.171.206.0/24" }] });
		return new Response("{}", { status: HTTP.notFound });
	}),
);

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const { handleEvents } = await import("@/server/ai-collect");
const bots = await import("@workspace/lib/ai-bots");

let brandId: string;
let key: string;
const now = new Date();
const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * MINUTE_MS);

function post(body: unknown) {
	return new Request("http://localhost/api/collect/v1/events", {
		method: "POST",
		body: JSON.stringify(body),
		headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.20", authorization: `Bearer ${key}` },
	});
}

function signedAgentEvent(minutesAgo: number) {
	const created = Math.floor(at(minutesAgo).getTime() / MS_PER_S);
	const keyid = bots.jwkThumbprint(jwk);
	const input = `sig1=("@authority" "signature-agent");created=${created};expires=${created + SIGNATURE_LIFETIME_S};keyid="${keyid}";alg="ed25519";tag="web-bot-auth"`;
	const agent = '"https://chatgpt.com"';
	const [params] = bots.parseSignatureInput(input);
	const base = bots.signatureBase(params as never, {
		signature: "",
		input,
		agent,
		authority: "agents.example",
	}) as string;
	const signature = `sig1=:${sign(null, Buffer.from(base), privateKey).toString("base64")}:`;
	return bots.buildCrawlEvent({
		userAgent: CHROME,
		url: "/panier?etape=2",
		status: HTTP.ok,
		host: "agents.example",
		method: "GET",
		ts: at(minutesAgo).toISOString(),
		ms: AGENT_MS,
		headers: { signature, "signature-input": input, "signature-agent": agent },
	});
}

beforeAll(async () => {
	brandId = await createBrand({ name: "Agents", website: SITE });
	key = (await bots.rotateCollectKey(brandId)).key;
});

afterAll(async () => {
	vi.unstubAllGlobals();
	await deleteBrand(brandId);
});

describe("signed agents and richer crawl data", () => {
	it("recognizes ChatGPT agent by its signature and verifies it, keeping neither query nor signature", async () => {
		const forged = { ...signedAgentEvent(MINUTES_AGO.forged), id: "forged" };
		forged.sig = { ...(forged.sig as NonNullable<typeof forged.sig>), authority: "other.example" };
		const blocked = {
			type: "crawl",
			ts: at(MINUTES_AGO.blocked).toISOString(),
			ua: SEARCHBOT,
			ip: "20.171.206.9",
			url: "/produits",
			status: HTTP.forbidden,
			challenge: true,
			ms: SEARCHBOT_MS,
		};
		const response = await handleEvents(post({ events: [signedAgentEvent(MINUTES_AGO.signed), forged, blocked] }));
		expect(await response.json()).toMatchObject({ accepted: 3 });
		const rows = await db.select().from(aiTrafficEvents).where(eq(aiTrafficEvents.brandId, brandId));
		expect(rows.map((row) => [row.crawlerId, row.verification, row.verifiedBy]).sort()).toEqual([
			["chatgpt-agent", "spoofed", null],
			["chatgpt-agent", "verified", "signature"],
			["oai-searchbot", "verified", "ip"],
		]);
		expect(JSON.stringify(rows)).not.toContain("etape");
		expect(JSON.stringify(rows)).not.toContain("sig1=");
	});

	it("adds signatures, firewall blocks and response times to the daily totals and the view", async () => {
		const daily = await db.select().from(aiCrawlerDaily).where(eq(aiCrawlerDaily.brandId, brandId));
		expect(daily.find((row) => row.crawlerId === "oai-searchbot")).toMatchObject({
			challengedHits: 1,
			durationMs: SEARCHBOT_MS,
			timedHits: 1,
		});
		await db.insert(brandPageIndex).values([
			{ brandId, url: `${SITE}/panier`, lastmod: at(THREE_DAYS_MINUTES) },
			{ brandId, url: `${SITE}/jamais-lue`, lastmod: at(HOUR_MINUTES) },
		]);
		const view = await bots.liveView(brandId, { days: WEEK });
		expect(view.crawlers.find((c) => c.id === "chatgpt-agent")).toMatchObject({
			kind: "agent",
			hits: 1,
			signed: 1,
			spoofed: 1,
		});
		expect(view.crawlers.find((c) => c.id === "oai-searchbot")).toMatchObject({ blocked: 1, avgMs: SEARCHBOT_MS });
		expect(view.freshness.neverRead.map((page) => page.path)).toEqual(["/jamais-lue"]);
		expect(view.freshness.pages.find((page) => page.path === "/panier")).toMatchObject({ stale: false });
		expect(view.statusClasses.find((row) => row.status === "4xx")).toMatchObject({ hits: 1 });
	});
});

describe("alerts", () => {
	const robots = parseRobots("User-agent: PerplexityBot\nDisallow: /");
	const posts: Array<{ body: string; headers: Record<string, string> }> = [];
	const poster = async (_url: URL, body: string, headers: Record<string, string>) => {
		posts.push({ body, headers });
		return HTTP.noContent;
	};

	it("opens an alert once, sends it to the webhook signed, and closes it when the problem goes away", async () => {
		const { secret } = await bots.setAlertWebhook(brandId, "https://hooks.example.com/mentazia", async () => [
			{ address: "93.184.216.34", family: 4 },
		]);
		const [settings] = await db.select().from(aiCollectSettings).where(eq(aiCollectSettings.brandId, brandId));
		expect(settings?.webhookSecret).not.toContain(secret);
		const brand = { id: brandId, website: SITE };
		const deps = { post: poster, robotsFor: async () => robots };

		expect(await bots.checkBrandAlerts(brand, now, deps)).toMatchObject({ notified: 1 });
		expect(posts).toHaveLength(1);
		const payload = JSON.parse(posts[0]?.body ?? "{}");
		expect(payload.alerts).toEqual([expect.objectContaining({ kind: "answer-blocked", subject: "perplexitybot" })]);
		const [t, v1] = (posts[0]?.headers["x-mentazia-signature"] ?? "").split(",").map((part) => part.split("=")[1]);
		expect(v1).toBe(
			createHmac("sha256", secret as string)
				.update(`${t}.${posts[0]?.body}`)
				.digest("hex"),
		);

		expect(await bots.checkBrandAlerts(brand, now, deps)).toMatchObject({ notified: 0 });
		expect(posts).toHaveLength(1);

		await bots.checkBrandAlerts(brand, now, {
			post: poster,
			robotsFor: async () => parseRobots("User-agent: *\nAllow: /"),
		});
		const [alert] = await db.select().from(aiBotAlerts).where(eq(aiBotAlerts.brandId, brandId));
		expect(alert?.resolvedAt).not.toBeNull();
		expect(await bots.alertsSince(brandId, at(HOUR_MINUTES))).toHaveLength(1);
	});
});
