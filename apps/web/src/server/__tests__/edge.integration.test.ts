import { randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { member, user } from "@workspace/lib/db/schema";
import { applyEvents } from "@workspace/lib/db/schema-apply";
import { brandEdgeSites, edgePages, edgeServeDaily } from "@workspace/lib/db/schema-edge";
import { geoKitAssets } from "@workspace/lib/db/schema-kit";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-for-sealing-0123456789");

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const ownership = await import("@workspace/lib/search-engines/site-ownership");
const edge = await import("@workspace/lib/edge");
const apply = await import("@workspace/lib/apply");
const route = await import("@/server/edge-route");
const { RateLimiter } = await import("@workspace/lib/ai-bots");

const SITE = "https://www.acme.example";
const OTHER = "https://www.rival.example";
const HTTP_OK = 200;
const HTTP_NOT_MODIFIED = 304;
const HOSTILE_LEVELS = 1_000;
const FAST_MS = 1_000;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_ACCEPTED = 202;
const HTTP_TOO_MANY = 429;
const TOKEN_CHARS = 43;
const GUESSES = 2;
const SERVED = 3;
const SERVED_TO_GPTBOT = 2;
const fakeToken = (char: string) => `mze_${char.repeat(TOKEN_CHARS)}`;
const GPTBOT = "Mozilla/5.0 (compatible; GPTBot/1.3; +https://openai.com/gptbot)";
const STATS_DAYS = 30;
const OUTSIDE = 100;
const FIRST_DAY = 7;
const TODAY = 5;

const paragraph = (words: string) =>
	`<p>${words} Acme accompagne les PME d’Afrique de l’Ouest avec des offres claires, un support en français, une facturation locale et des délais tenus pour chaque projet.</p>`;
const pageHtml = (heading: string, words = "Nos services.") =>
	`<!doctype html><html lang="fr"><head><title>${heading}</title></head><body><nav>Menu</nav><main><h1>${heading}</h1>${paragraph(words)}${paragraph("Deuxième paragraphe.")}</main></body></html>`;

let html = pageHtml("Tarifs");
const fetchPage = async (url: URL) => ({
	status: url.hostname.endsWith("acme.example") ? HTTP_OK : HTTP_NOT_FOUND,
	headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
	body: html,
});

let brandId: string;
let rivalId: string;
let admin: string;
let viewer: string;
let rivalAdmin: string;
let token = "";
let rivalToken = "";

async function addMember(organizationId: string, role: string): Promise<string> {
	const id = `user-${randomUUID()}`;
	await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
	await db.insert(member).values({ id: `m-${id}`, organizationId, userId: id, role, createdAt: new Date() });
	return id;
}

async function verify(brand: string): Promise<void> {
	const { token: proof } = await ownership.siteVerification(brand);
	await ownership.verifySite(brand, {
		resolveTxt: async () => [[`mentazia-site-verification=${proof}`]],
		fetchPage: async () => null,
	});
}

function call(path: string, auth: string, init: RequestInit = {}): Promise<Response> {
	const request = new Request(`https://app.mentazia.test/api/edge/v1/${path}`, {
		...init,
		headers: { authorization: `Bearer ${auth}`, "x-forwarded-for": "203.0.113.9", ...(init.headers ?? {}) },
	});
	const [splat] = path.split("?");
	return init.method === "POST" ? route.edgeReport(request) : route.edgeGet(request, splat ?? "");
}

async function pageId(brand: string, path: string): Promise<string> {
	const pages = await db.select().from(edgePages).where(eq(edgePages.brandId, brand));
	return pages.find((page) => page.path === path)?.id ?? "";
}

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme", website: SITE });
	rivalId = await createBrand({ name: "Rival", website: OTHER });
	admin = await addMember(brandId, "admin");
	viewer = await addMember(brandId, "member");
	rivalAdmin = await addMember(rivalId, "owner");
	await verify(brandId);
	await verify(rivalId);
});

afterAll(async () => {
	await db.delete(applyEvents).where(inArray(applyEvents.brandId, [brandId, rivalId]));
	await db.delete(geoKitAssets).where(inArray(geoKitAssets.brandId, [brandId, rivalId]));
	await Promise.all([brandId, rivalId].map(deleteBrand));
	await db.delete(user).where(inArray(user.id, [admin, viewer, rivalAdmin]));
	vi.unstubAllEnvs();
});

describe("setting up", () => {
	it("gives a token once, to admins only, and stores only its hash and a sealed copy", async () => {
		await expect(edge.setUpEdge(brandId, viewer)).rejects.toThrow();
		const first = await edge.setUpEdge(brandId, admin);
		token = first.token ?? "";
		expect(edge.looksLikeEdgeToken(token)).toBe(true);
		expect((await edge.setUpEdge(brandId, admin)).token).toBeNull();
		const [row] = await db.select().from(brandEdgeSites).where(eq(brandEdgeSites.brandId, brandId));
		expect(row?.tokenHash).toBe(edge.hashEdgeToken(token));
		expect(row?.tokenSealed).not.toContain(token);
		expect(await edge.revealEdgeToken(brandId, admin)).toBe(token);
		await expect(edge.revealEdgeToken(brandId, viewer)).rejects.toThrow();
		rivalToken = (await edge.setUpEdge(rivalId, rivalAdmin)).token ?? "";
		await edge.updateEdgeSettings(brandId, admin, { platform: "cloudflare" });
	});
});

describe("AI version of a page", () => {
	it("is read, kept as a revision waiting for approval, and never served before it", async () => {
		const page = await edge.addEdgePage(brandId, `${SITE}/tarifs/?utm=x#top`, admin);
		expect(page.path).toBe("/tarifs");
		await expect(edge.addEdgePage(brandId, "https://evil.example/x", admin)).rejects.toThrow("off-domain");
		expect(await edge.refreshEdgePage(brandId, page.id, { fetchPage })).toBe("new-revision");
		const detail = await edge.edgePageDetail(brandId, page.id);
		expect(detail.page.status).toBe("review");
		expect(detail.latest?.markdown).toContain("# Tarifs");
		expect(detail.latest?.markdown).not.toContain("Menu");
		expect(detail.live).toBeNull();
		const response = await call("page?path=/tarifs", token);
		expect(response.status).toBe(HTTP_NOT_FOUND);
	});

	it("is served once approved, with an ETag, a short cache and 304 on a match", async () => {
		const id = await pageId(brandId, "/tarifs");
		const detail = await edge.edgePageDetail(brandId, id);
		await expect(edge.approveRevision(brandId, id, detail.latest?.id ?? "", viewer)).rejects.toThrow();
		await edge.approveRevision(brandId, id, detail.latest?.id ?? "", admin);
		const manifest = (await (await call("manifest", token)).json()) as { md: Record<string, string>; domain: string };
		expect(manifest.domain).toBe("acme.example");
		const etag = manifest.md["/tarifs"] ?? "";
		const response = await call("page?path=/tarifs.md", token);
		expect(response.status).toBe(HTTP_OK);
		expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
		expect(response.headers.get("etag")).toBe(`"${etag}"`);
		expect(response.headers.get("cache-control")).toBe("private, max-age=300");
		expect(await response.text()).toContain("# Tarifs");
		const again = await call("page?path=/tarifs", token, { headers: { "if-none-match": `"${etag}"` } });
		expect(again.status).toBe(HTTP_NOT_MODIFIED);
		const nginx = await call("page", token, { headers: { "x-mentazia-path": "/tarifs/?q=1" } });
		expect(nginx.status).toBe(HTTP_OK);
		expect(await (await call("files.txt", token)).text()).toBe("md\ttarifs.md\t/tarifs\n");
	});

	it("keeps serving the approved version while a changed page waits for review", async () => {
		const id = await pageId(brandId, "/tarifs");
		expect(await edge.refreshEdgePage(brandId, id, { fetchPage })).toBe("unchanged");
		html = pageHtml("Tarifs 2027", "Nouvelles offres.");
		expect(await edge.refreshEdgePage(brandId, id, { fetchPage })).toBe("new-revision");
		const detail = await edge.edgePageDetail(brandId, id);
		expect(detail.page.status).toBe("live-update");
		expect(detail.live?.markdown).toContain("# Tarifs\n");
		expect(detail.latest?.markdown).toContain("Tarifs 2027");
		expect(await (await call("page?path=/tarifs", token)).text()).not.toContain("2027");
	});

	it("refuses a page whose redirects end on another site", async () => {
		const id = await pageId(brandId, "/tarifs");
		const elsewhere = async () => ({
			url: `${OTHER}/tarifs`,
			status: HTTP_OK,
			headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
			body: pageHtml("Rival", "Tout autre chose."),
		});
		await expect(edge.refreshEdgePage(brandId, id, { fetchPage: elsewhere })).rejects.toMatchObject({
			code: "off-domain",
		});
	});

	it("refuses a page with too little text rather than inventing one", async () => {
		const page = await edge.addEdgePage(brandId, `${SITE}/app`, admin);
		html = '<html><body><div id="root"></div><script src="/app.js"></script></body></html>';
		await expect(edge.refreshEdgePage(brandId, page.id, { fetchPage })).rejects.toThrow("too-little-text");
		expect((await edge.edgePageDetail(brandId, page.id)).page.status).toBe("error");
	});

	it("refuses a deeply nested page in milliseconds instead of parsing it", async () => {
		const page = await edge.addEdgePage(brandId, `${SITE}/piege`, admin);
		html = `<html><body>${"<div>".repeat(HOSTILE_LEVELS)}texte</body></html>`;
		const start = performance.now();
		await expect(edge.refreshEdgePage(brandId, page.id, { fetchPage })).rejects.toThrow("too-complex");
		expect(performance.now() - start).toBeLessThan(FAST_MS);
		const detail = await edge.edgePageDetail(brandId, page.id);
		expect(detail.page).toMatchObject({ status: "error", lastError: "too-complex" });
	});

	it("reports a refresh failure that is not a known page problem", async () => {
		const onError = vi.fn();
		const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const broken = async () => ({ status: HTTP_OK, headers: undefined as unknown as Headers, body: "" });
		const result = await edge.refreshEdgeBrand(brandId, { fetchPage: broken, onError });
		expect(result.failed).toBe(result.pages);
		expect(result.pages).toBeGreaterThan(0);
		expect(onError).toHaveBeenCalledWith(expect.any(TypeError));
		expect(logged).toHaveBeenCalled();
		logged.mockRestore();
	});

	it("stops serving a removed page at once", async () => {
		const id = await pageId(brandId, "/tarifs");
		await edge.removeEdgePage(brandId, id, admin);
		expect((await call("page?path=/tarifs", token)).status).toBe(HTTP_NOT_FOUND);
		expect(await (await call("files.txt", token)).text()).toBe("");
		await edge.addEdgePage(brandId, `${SITE}/tarifs`, admin);
		html = pageHtml("Tarifs");
		const back = await pageId(brandId, "/tarifs");
		expect((await edge.edgePageDetail(brandId, back)).page.status).toBe("review");
		expect((await call("page?path=/tarifs", token)).status).toBe(HTTP_NOT_FOUND);
	});
});

describe("the public endpoint", () => {
	it("refuses a wrong token, never shows another brand's data, and limits guessing", async () => {
		expect((await call("manifest", fakeToken("B"))).status).toBe(HTTP_UNAUTHORIZED);
		const rival = (await (await call("manifest", rivalToken)).json()) as { md: Record<string, string>; domain: string };
		expect(rival.domain).toBe("rival.example");
		expect(rival.md).toEqual({});
		expect((await call("page?path=/tarifs", rivalToken)).status).toBe(HTTP_NOT_FOUND);
		const failed = new RateLimiter({ capacity: GUESSES, perSecond: 0 });
		const guess = (value: string) =>
			route.edgeGet(
				new Request("https://app.mentazia.test/api/edge/v1/manifest", {
					headers: { authorization: `Bearer ${value}`, "x-forwarded-for": "198.51.100.7" },
				}),
				"manifest",
				{ limiters: { failedTokens: failed } },
			);
		await guess(fakeToken("C"));
		await guess(fakeToken("D"));
		expect((await guess(token)).status).toBe(HTTP_TOO_MANY);
	});

	it("records the heartbeat, what was served and the crawler visits", async () => {
		const response = await call("events", token, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				heartbeat: { version: "1.0.0", platform: "cloudflare", syncedAt: new Date().toISOString() },
				served: [
					{ ua: GPTBOT, kind: "markdown", path: "/tarifs" },
					{ ua: GPTBOT, kind: "markdown", path: "/" },
					{ ua: "curl/8", kind: "markdown", path: "/" },
				],
				events: [
					{
						type: "crawl",
						id: randomUUID(),
						ts: new Date().toISOString(),
						ua: GPTBOT,
						url: "/tarifs",
						status: HTTP_OK,
					},
				],
			}),
		});
		expect(response.status).toBe(HTTP_ACCEPTED);
		expect(await response.json()).toMatchObject({ accepted: 1, served: SERVED });
		const stats = await edge.edgeStats(brandId);
		expect(stats.markdown).toBe(SERVED);
		expect(stats.byBot.find((bot) => bot.botId === "gptbot")?.markdown).toBe(SERVED_TO_GPTBOT);
		expect((await edge.edgeChannel(brandId)).state).toBe("installed");
		const rivalStats = await db.select().from(edgeServeDaily).where(eq(edgeServeDaily.brandId, rivalId));
		expect(rivalStats).toEqual([]);
	});

	it("counts exactly the last 30 days, today included", async () => {
		const now = new Date("2031-03-31T12:00:00Z");
		const row = (day: string, count: number) => ({ brandId: rivalId, day, botId: "gptbot", kind: "markdown", count });
		await db
			.insert(edgeServeDaily)
			.values([row("2031-03-01", OUTSIDE), row("2031-03-02", FIRST_DAY), row("2031-03-31", TODAY)]);
		const stats = await edge.edgeStats(rivalId, now);
		expect(stats.days).toBe(STATS_DAYS);
		expect(stats.markdown).toBe(FIRST_DAY + TODAY);
		await db.delete(edgeServeDaily).where(eq(edgeServeDaily.brandId, rivalId));
	});
});

describe("Kit GEO through the edge channel", () => {
	async function addAsset(kind: string, payload: Record<string, unknown>): Promise<string> {
		const [row] = await db
			.insert(geoKitAssets)
			.values({ brandId, recommendationKey: `rec-${kind}`, kind: kind as never, title: `Asset ${kind}`, payload })
			.returning({ id: geoKitAssets.id });
		return row?.id ?? "";
	}

	it("is offered once the interceptor is installed, previews, applies, logs and undoes", async () => {
		const id = await addAsset("jsonld", { scope: "site", json: { "@type": "Organization", name: "Acme" } });
		const preview = await apply.previewAsset(brandId, id, { mode: "draft", actorUserId: admin });
		expect(preview.channels).toContain("edge");
		expect(preview.channel).toBe("edge");
		expect(preview.changes[0]?.after).toContain('"Organization"');
		const result = await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin, channel: "edge" });
		expect(result).toMatchObject({ outcome: "applied", channel: "edge" });
		const manifest = (await (await call("manifest", token)).json()) as { ld: Record<string, unknown[]> };
		expect(manifest.ld["*"]).toEqual([{ "@context": "https://schema.org", "@type": "Organization", name: "Acme" }]);
		await db
			.update(geoKitAssets)
			.set({ payload: { scope: "site", json: { "@type": "Organization", name: "Acme SA" } } })
			.where(eq(geoKitAssets.id, id));
		const edited = (await (await call("manifest", token)).json()) as { ld: Record<string, { name: string }[]> };
		expect(edited.ld["*"]?.[0]?.name).toBe("Acme");
		await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin, channel: "edge" });
		const reapplied = (await (await call("manifest", token)).json()) as { ld: Record<string, { name: string }[]> };
		expect(reapplied.ld["*"]?.[0]?.name).toBe("Acme SA");
		await apply.revertAsset(brandId, id, { actorUserId: admin });
		const after = (await (await call("manifest", token)).json()) as { ld: Record<string, unknown[]> };
		expect(after.ld).toEqual({});
		const log = await apply.applyHistory(brandId, { assetId: id });
		expect(log.map((event) => `${event.action}:${event.channel}`)).toEqual(["revert:edge", "apply:edge", "apply:edge"]);
	});

	it("publishes content only with consent, and refuses what the platform cannot do", async () => {
		const faq = await addAsset("faq", {
			url: `${SITE}/tarifs`,
			items: [{ question: "Prix ?", answer: "15 000 FCFA." }],
		});
		await expect(
			apply.applyAsset(brandId, faq, { mode: "draft", actorUserId: admin, channel: "edge" }),
		).rejects.toThrow();
		await expect(
			apply.applyAsset(brandId, faq, { mode: "publish", actorUserId: admin, channel: "edge" }),
		).rejects.toThrow();
		await apply.applyAsset(brandId, faq, {
			mode: "publish",
			confirmPublish: true,
			actorUserId: admin,
			channel: "edge",
		});
		const manifest = (await (await call("manifest", token)).json()) as { body: Record<string, string> };
		expect(manifest.body["/tarifs"]).toContain("15 000 FCFA.");

		await edge.updateEdgeSettings(brandId, admin, { platform: "vercel" });
		const meta = await addAsset("meta", { url: `${SITE}/tarifs`, title: "Tarifs 2027" });
		const preview = await apply.previewAsset(brandId, meta, { mode: "draft", actorUserId: admin });
		expect(preview.channels).not.toContain("edge");
		await expect(
			apply.applyAsset(brandId, meta, { mode: "draft", actorUserId: admin, channel: "edge" }),
		).rejects.toThrow();
	});

	it("does not report a change as missing right after applying it while the interceptor's copy is a minute old", async () => {
		const id = await addAsset("jsonld", { scope: "site", json: { "@type": "Organization", name: "Acme Check" } });
		await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin, channel: "edge" });
		const fetchPage = vi.fn();
		const verification = await apply.verifyAfterApply(brandId, id, { actorUserId: admin }, { verify: { fetchPage } });
		expect(verification.status).toBe("skipped");
		expect(verification.note).toMatch(/minute/);
		expect(fetchPage).not.toHaveBeenCalled();
		await apply.revertAsset(brandId, id, { actorUserId: admin });
	});

	it("waits for a change a platform has not published yet before checking it", async () => {
		const id = await addAsset("meta", { url: `${SITE}/tarifs`, title: "Tarifs en attente" });
		await db
			.update(geoKitAssets)
			.set({
				status: "applied",
				revertData: { channel: "webflow", mode: "publish", payloadHash: "h", answer: { status: "pending" } },
			})
			.where(eq(geoKitAssets.id, id));
		const fetchPage = vi.fn();
		const verification = await apply.verifyAfterApply(brandId, id, { actorUserId: admin }, { verify: { fetchPage } });
		expect(verification.status).toBe("skipped");
		expect(fetchPage).not.toHaveBeenCalled();
		const log = await apply.applyHistory(brandId, { assetId: id });
		expect(log.filter((event) => event.action === "verify")).toEqual([]);
	});

	it("lets the interceptor pass everything through when paused", async () => {
		await edge.updateEdgeSettings(brandId, admin, { active: false });
		const manifest = (await (await call("manifest", token)).json()) as {
			enabled: boolean;
			body: Record<string, string>;
		};
		expect(manifest.enabled).toBe(false);
		expect(manifest.body).toEqual({});
		await edge.updateEdgeSettings(brandId, admin, { active: true });
	});
});

describe("installation test", () => {
	it("checks the page as a visitor and as an AI crawler asking for Markdown", async () => {
		const id = await pageId(brandId, "/tarifs");
		const detail = await edge.edgePageDetail(brandId, id);
		if (detail.latest?.status === "pending") await edge.approveRevision(brandId, id, detail.latest.id, admin);
		const markdown = (await edge.edgePageDetail(brandId, id)).live?.markdown ?? "";
		await edge.updateEdgeSettings(brandId, admin, { platform: "cloudflare" });
		const site = async (url: URL, userAgent: string) => {
			const ai = userAgent.includes("GPTBot") || url.pathname.endsWith(".md");
			return ai
				? {
						url: url.toString(),
						status: HTTP_OK,
						headers: new Headers({
							"content-type": "text/markdown; charset=utf-8",
							vary: "Accept, User-Agent",
							"x-mentazia-edge": "1.0.0",
						}),
						body: markdown,
					}
				: {
						url: url.toString(),
						status: HTTP_OK,
						headers: new Headers({ "content-type": "text/html", "x-mentazia-edge": "1.0.0" }),
						body: '<html><head><link rel="alternate" type="text/markdown" href="/tarifs.md"></head></html>',
					};
		};
		const result = await edge.testInstallation(brandId, { fetchPage: site });
		expect(result.url).toBe("https://acme.example/tarifs");
		expect(result.checks.filter((check) => !check.ok)).toEqual([]);
		expect(result.status).toBe("ok");

		const broken = await edge.testInstallation(brandId, {
			fetchPage: async (url) => ({
				url: url.toString(),
				status: HTTP_OK,
				headers: new Headers({ "content-type": "text/html" }),
				body: "<html></html>",
			}),
		});
		expect(broken.status).toBe("partial");
		expect(broken.checks.find((check) => check.label.includes("Version IA"))?.ok).toBe(false);
	});
});
