import { generateKeyPairSync, randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brandSearchSettings, brandSearchSnapshots, member, organization, user } from "@workspace/lib/db/schema";
import { clientReportSchedules, organizationFreePlans } from "@workspace/lib/db/schema-agency";
import { aiCollectSettings, aiGa4Daily } from "@workspace/lib/db/schema-ai-bots";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const KEY_BITS = 2048;
const HTTP = { ok: 200, notFound: 404, error: 500 } as const;
const TOKEN_TTL_S = 3600;
const LEGACY_SESSIONS = 3;

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: KEY_BITS });
const account = {
	clientEmail: "m@p.iam.gserviceaccount.com",
	privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};
vi.stubEnv(
	"GOOGLE_SERVICE_ACCOUNT_JSON",
	JSON.stringify({ client_email: account.clientEmail, private_key: account.privateKey }),
);
// A cloud organization with no plan yet, so the free plan can be taken.
vi.mock("../../../../../packages/lib/src/entitlements", async (importOriginal) => ({
	...(await importOriginal<typeof import("@workspace/lib/entitlements")>()),
	getOrgEntitlements: async () => ({ unlimited: false, standing: "none" }),
}));
// Nothing here may reach Google or a customer's site.
const outbound = vi.fn(async () => new Response("{}", { status: HTTP.error }));
vi.stubGlobal("fetch", outbound);

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const ownership = await import("@workspace/lib/search-engines/site-ownership");
const { syncGoogle } = await import("@workspace/lib/search-engines/sync");
const bots = await import("@workspace/lib/ai-bots");
const agency = await import("@workspace/lib/agency");
const { assertBrandAdmin, canManageBrand } = await import("@/lib/auth/brand-admin");

let acme: string;
let attacker: string;
const users: string[] = [];

function sitePages(pages: Record<string, string>) {
	return async (url: URL) => {
		const body = pages[url.toString()];
		return { url: url.toString(), status: body === undefined ? HTTP.notFound : HTTP.ok, body: body ?? "" };
	};
}

async function tokenOf(brandId: string): Promise<string> {
	return (await ownership.siteVerification(brandId)).token;
}

async function addUser(): Promise<string> {
	const id = `user-${randomUUID()}`;
	await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
	users.push(id);
	return id;
}

beforeAll(async () => {
	acme = await createBrand({ name: "Acme", website: "https://www.acme.example" });
	attacker = await createBrand({ name: "Mallory", website: "https://mallory.example" });
});

afterAll(async () => {
	await db.delete(aiGa4Daily).where(inArray(aiGa4Daily.brandId, [acme, attacker]));
	await db.delete(aiCollectSettings).where(inArray(aiCollectSettings.brandId, [acme, attacker]));
	await db.delete(clientReportSchedules).where(inArray(clientReportSchedules.brandId, [acme, attacker]));
	await Promise.all([acme, attacker].map(deleteBrand));
	if (users.length > 0) await db.delete(user).where(inArray(user.id, users));
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

describe("Search Console properties need a verified site", () => {
	it("refuses any property before the site is verified", async () => {
		expect(await ownership.searchConsoleRefusal(attacker, "sc-domain:acme.example")).toBe("unverified");
		expect(await ownership.searchConsoleRefusal(acme, "sc-domain:acme.example")).toBe("unverified");
	});

	it("verifies by meta tag, file or DNS record, and nothing else", async () => {
		const token = await tokenOf(acme);
		expect(await ownership.verifySite(acme, { resolveTxt: async () => [], fetchPage: sitePages({}) })).toEqual({
			ok: false,
			code: "not-found",
		});

		const meta = `<html><head><meta name="mentazia-site-verification" content="${token}"></head><body></body></html>`;
		expect(
			await ownership.verifySite(acme, {
				resolveTxt: async () => [],
				fetchPage: sitePages({ "https://www.acme.example/": meta }),
			}),
		).toEqual({ ok: true, method: "meta" });

		expect(
			await ownership.verifySite(acme, {
				resolveTxt: async () => [],
				fetchPage: sitePages({ "https://www.acme.example/.well-known/mentazia-verification.txt": `${token}\n` }),
			}),
		).toEqual({ ok: true, method: "file" });

		expect(
			await ownership.verifySite(acme, {
				resolveTxt: async (host) => (host === "acme.example" ? [[`mentazia-site-verification=${token}`]] : []),
				fetchPage: sitePages({}),
			}),
		).toEqual({ ok: true, method: "dns" });
		expect(await ownership.verifiedDomain(acme)).toBe("acme.example");
	});

	it("accepts only properties on the verified domain", async () => {
		expect(await ownership.searchConsoleRefusal(acme, "sc-domain:acme.example")).toBeNull();
		expect(await ownership.searchConsoleRefusal(acme, "https://acme.example/")).toBeNull();
		expect(await ownership.searchConsoleRefusal(acme, "sc-domain:blog.acme.example")).toBeNull();
		expect(await ownership.searchConsoleRefusal(acme, "sc-domain:victim.example")).toBe("domain-mismatch");

		// The attacker proves their own site, which still doesn't open someone else's.
		const token = await tokenOf(attacker);
		await ownership.verifySite(attacker, {
			resolveTxt: async () => [[`mentazia-site-verification=${token}`]],
			fetchPage: sitePages({}),
		});
		expect(await ownership.searchConsoleRefusal(attacker, "sc-domain:acme.example")).toBe("domain-mismatch");
	});

	it("refuses a property another organization already reads for its verified site", async () => {
		await db.insert(brandSearchSettings).values({ brandId: acme, googleProperty: "sc-domain:acme.example" });
		const twin = await createBrand({ name: "Acme bis", website: "https://acme.example" });
		try {
			const token = await tokenOf(twin);
			await ownership.verifySite(twin, {
				resolveTxt: async () => [[`mentazia-site-verification=${token}`]],
				fetchPage: sitePages({}),
			});
			expect(await ownership.searchConsoleRefusal(twin, "sc-domain:acme.example", { checkElsewhere: true })).toBe(
				"linked-elsewhere",
			);
			expect(await ownership.searchConsoleRefusal(acme, "sc-domain:acme.example", { checkElsewhere: true })).toBeNull();
		} finally {
			await deleteBrand(twin);
		}
	});

	it("pauses the sync of a brand linked before verification, keeping its data", async () => {
		await db.insert(brandSearchSettings).values({ brandId: attacker, googleProperty: "sc-domain:acme.example" });
		await db.insert(brandSearchSnapshots).values({ brandId: attacker, provider: "google", data: { old: true } });
		outbound.mockClear();
		expect(await syncGoogle(attacker)).toEqual({ ok: false, code: "domain-mismatch" });
		expect(outbound).not.toHaveBeenCalled();
		const [settings] = await db.select().from(brandSearchSettings).where(eq(brandSearchSettings.brandId, attacker));
		expect(settings).toMatchObject({ googleStatus: "error", googleError: "domain-mismatch" });
		const kept = await db.select().from(brandSearchSnapshots).where(eq(brandSearchSnapshots.brandId, attacker));
		expect(kept).toHaveLength(1);
	});
});

describe("GA4 properties need a web stream on the verified site", () => {
	const streams = (defaultUri: string) =>
		(async (url: string | URL) => {
			if (String(url).includes("oauth2")) return Response.json({ access_token: "tok", expires_in: TOKEN_TTL_S });
			if (String(url).includes("analyticsadmin")) {
				return Response.json({
					dataStreams: [{ type: "IOS_APP_DATA_STREAM" }, { type: "WEB_DATA_STREAM", webStreamData: { defaultUri } }],
				});
			}
			return Response.json({ rows: [] });
		}) as typeof fetch;

	it("accepts a stream on the brand's domain and refuses another site's", async () => {
		expect(await bots.ga4LinkRefusal(acme, "123456789", account, streams("https://www.acme.example"))).toBeNull();
		expect(await bots.ga4LinkRefusal(acme, "123456789", account, streams("victim.example"))).toBe("domain-mismatch");
		expect(await bots.ga4LinkRefusal(attacker, "123456789", account, streams("https://www.acme.example"))).toBe(
			"domain-mismatch",
		);
	});

	it("refuses a property another organization already reads", async () => {
		await bots.setGa4Property(acme, "123456789");
		const twin = await createBrand({ name: "Acme bis", website: "https://acme.example" });
		try {
			const token = await tokenOf(twin);
			await ownership.verifySite(twin, {
				resolveTxt: async () => [[`mentazia-site-verification=${token}`]],
				fetchPage: sitePages({}),
			});
			expect(await bots.ga4LinkRefusal(twin, "123456789", account, streams("acme.example"))).toBe("linked-elsewhere");
		} finally {
			await db.delete(aiCollectSettings).where(eq(aiCollectSettings.brandId, twin));
			await deleteBrand(twin);
		}
	});

	it("pauses the nightly sync of an unverified brand without deleting its figures", async () => {
		const fresh = await createBrand({ name: "Legacy", website: "https://legacy.example" });
		try {
			await bots.setGa4Property(fresh, "987654321");
			await db
				.insert(aiGa4Daily)
				.values({
					brandId: fresh,
					day: "2026-12-01",
					assistant: "chatgpt",
					sessions: LEGACY_SESSIONS,
					keyEvents: 0,
					revenue: 0,
				});
			const fetcher = vi.fn(streams("legacy.example"));
			expect(await bots.syncGa4(fresh, account, { fetcher })).toEqual({ ok: false, code: "unverified" });
			expect(fetcher).not.toHaveBeenCalled();
			expect(await db.select().from(aiGa4Daily).where(eq(aiGa4Daily.brandId, fresh))).toHaveLength(1);
			const settings = await bots.collectSettings(fresh);
			expect(settings).toMatchObject({ ga4Status: "error", ga4Error: "unverified" });
		} finally {
			await db.delete(aiGa4Daily).where(eq(aiGa4Daily.brandId, fresh));
			await db.delete(aiCollectSettings).where(eq(aiCollectSettings.brandId, fresh));
			await deleteBrand(fresh);
		}
	});
});

describe("settings that reach outside are for org admins", () => {
	it("lets owners and admins through and stops members and outsiders", async () => {
		const [owner, admin, plain, outsider] = [await addUser(), await addUser(), await addUser(), await addUser()];
		const now = new Date();
		await db.insert(member).values([
			{ id: randomUUID(), organizationId: acme, userId: owner, role: "owner", createdAt: now },
			{ id: randomUUID(), organizationId: acme, userId: admin, role: "admin", createdAt: now },
			{ id: randomUUID(), organizationId: acme, userId: plain, role: "member", createdAt: now },
		]);
		await expect(assertBrandAdmin(owner, acme)).resolves.toBeUndefined();
		await expect(assertBrandAdmin(admin, acme)).resolves.toBeUndefined();
		await expect(assertBrandAdmin(plain, acme)).rejects.toThrow();
		await expect(assertBrandAdmin(outsider, acme)).rejects.toThrow();
		await expect(assertBrandAdmin(admin, attacker)).rejects.toThrow();
		expect(await canManageBrand(plain, acme)).toBe(false);
	});
});

describe("report unsubscribes", () => {
	it("stay in force when the sender adds the address back; the recipient can lift them", async () => {
		const input = { enabled: true, frequency: "monthly" as const, locale: "fr" as const };
		await agency.saveReportSchedule(acme, { ...input, recipients: ["client@example.test"] });
		await agency.unsubscribeRecipient(acme, "Client@example.test");
		await agency.saveReportSchedule(acme, { ...input, recipients: [] });
		const again = await agency.saveReportSchedule(acme, { ...input, recipients: ["client@example.test"] });
		expect(again.unsubscribed).toEqual(["client@example.test"]);
		expect(await agency.unsubscribedRecipients(acme)).toContain("client@example.test");

		await agency.resubscribeRecipient(acme, "client@example.test");
		expect((await agency.readReportSchedule(acme)).unsubscribed).toEqual([]);
	});
});

describe("free plan", () => {
	it("goes to one organization per person, even when asked twice at once", async () => {
		const person = await addUser();
		const orgs = [`org-${randomUUID()}`, `org-${randomUUID()}`, `org-${randomUUID()}`];
		await db.insert(organization).values(orgs.map((id) => ({ id, name: id, slug: id, createdAt: new Date() })));
		try {
			const results = await Promise.all(orgs.map((id) => agency.activateFreePlan(id, person)));
			expect(results.filter((result) => result.ok)).toHaveLength(1);
			expect(results.filter((result) => !result.ok)).toEqual([
				{ ok: false, reason: "already-used" },
				{ ok: false, reason: "already-used" },
			]);
			const rows = await db
				.select()
				.from(organizationFreePlans)
				.where(eq(organizationFreePlans.activatedByUserId, person));
			expect(rows).toHaveLength(1);
		} finally {
			await db.delete(organization).where(inArray(organization.id, orgs));
		}
	});
});
