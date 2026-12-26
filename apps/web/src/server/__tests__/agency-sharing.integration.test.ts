import { db } from "@workspace/lib/db/db";
import { brandAccessLinks, clientReportDeliveries, clientReportSchedules } from "@workspace/lib/db/schema-agency";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-0123456789abcdef");
vi.stubEnv("APP_URL", "https://app.example");

const { createBrand, createCompetitor, createPrompt, createRun, deleteBrand, rebuildRollups } = await import(
	"@/test/integration/stats-fixtures"
);
const agency = await import("@workspace/lib/agency");
const sharing = await import("@/server/sharing");
const { runDueClientReports, sendClientReport } = await import("@workspace/deployment/client-reports");

type EmailContent = Parameters<NonNullable<Parameters<typeof sendClientReport>[1]["send"]>>[1];

const NOW = new Date("2026-12-10T12:00:00Z");
const LATER = new Date("2026-12-10T12:30:00Z");

let acme: string;
let other: string;

beforeAll(async () => {
	acme = await createBrand({ name: "Acme", website: "https://acme.example" });
	other = await createBrand({ name: "Globex", website: "https://globex.example" });
	await createCompetitor(acme, "Rival");
	await createCompetitor(other, "SecretCorp");
	const prompt = await createPrompt(acme, { value: "meilleur crm" });
	const otherPrompt = await createPrompt(other, { value: "secret question" });
	for (const [day, mentioned] of [
		["2026-12-05", true],
		["2026-12-06", false],
		["2026-12-07", true],
	] as const) {
		await createRun(acme, prompt, { at: `${day}T10:00:00Z`, brandMentioned: mentioned, competitors: ["Rival"] });
	}
	await createRun(other, otherPrompt, {
		at: "2026-12-06T10:00:00Z",
		brandMentioned: true,
		competitors: ["SecretCorp"],
	});
	await rebuildRollups(acme);
	await rebuildRollups(other);
});

afterAll(async () => {
	for (const brandId of [acme, other]) {
		await db.delete(clientReportDeliveries).where(eq(clientReportDeliveries.brandId, brandId));
		await db.delete(clientReportSchedules).where(eq(clientReportSchedules.brandId, brandId));
		await db.delete(brandAccessLinks).where(eq(brandAccessLinks.brandId, brandId));
		await deleteBrand(brandId);
	}
	vi.unstubAllEnvs();
});

function tokenOf(url: string): string {
	return decodeURIComponent(url.split("/").pop() ?? "").replace(/\.csv$/, "");
}

describe("shared dashboard links", () => {
	it("open one brand's dashboard, count views, and show nothing of another brand", async () => {
		const { url, link } = await sharing.createShareLink(acme, "user-1", {
			kind: "dashboard",
			label: "Client",
			expiresInDays: null,
		});
		expect(url).toMatch(/^https:\/\/app\.example\/partage\/mzd_/);
		const result = await sharing.readSharedDashboard(tokenOf(url), 30, NOW);
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		expect(result.data.brandName).toBe("Acme");
		expect(result.data.runs).toBe(3);
		expect(result.data.visibility).toBeCloseTo(2 / 3);
		expect(result.data.shareOfVoice.map((entry) => entry.name)).toContain("Rival");
		expect(JSON.stringify(result)).not.toMatch(/SecretCorp|Globex|secret question/);
		expect(result.data.trend.map((point) => point.date)).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);

		const [stored] = (await agency.listAccessLinks(acme)).filter((row) => row.id === link.id);
		expect(stored.viewCount).toBe(1);
		expect(stored.lastViewedAt).toBe(NOW.toISOString());
	});

	it("stores only a hash of the token", async () => {
		const { url, link } = await sharing.createShareLink(acme, "user-1", {
			kind: "dashboard",
			label: "Hash",
			expiresInDays: null,
		});
		const [row] = await db.select().from(brandAccessLinks).where(eq(brandAccessLinks.id, link.id));
		expect(row.tokenHash).toBe(agency.hashAccessToken(tokenOf(url)));
		expect(JSON.stringify(row)).not.toContain(tokenOf(url));
	});

	it("refuses a revoked link, and only the brand's own member can revoke it", async () => {
		const { url, link } = await sharing.createShareLink(acme, "user-1", {
			kind: "dashboard",
			label: "Revoke me",
			expiresInDays: null,
		});
		await sharing.revokeShareLink(other, link.id);
		expect((await sharing.readSharedDashboard(tokenOf(url), 7, NOW)).status).toBe("ok");
		await sharing.revokeShareLink(acme, link.id);
		expect((await sharing.readSharedDashboard(tokenOf(url), 7, NOW)).status).toBe("not-found");
	});

	it("refuses an expired link", async () => {
		const { link, token } = await agency.createAccessLink(
			{ brandId: acme, kind: "dashboard", label: "Old", expiresAt: new Date("2026-12-01T00:00:00Z") },
			NOW,
		);
		expect(link.active).toBe(false);
		expect((await sharing.readSharedDashboard(token, 30, NOW)).status).toBe("not-found");
	});

	it("refuses a feed token, an unknown token and junk", async () => {
		const { token } = await agency.createAccessLink(
			{ brandId: acme, kind: "feed", label: "Feed", expiresAt: null },
			NOW,
		);
		expect((await sharing.readSharedDashboard(token, 30, NOW)).status).toBe("not-found");
		expect((await sharing.readSharedDashboard(agency.newAccessToken("dashboard"), 30, NOW)).status).toBe("not-found");
		expect((await sharing.readSharedDashboard("'; drop table brands; --", 30, NOW)).status).toBe("not-found");
	});
});

describe("data feed", () => {
	it("returns the brand's daily series as CSV and JSON", async () => {
		const { url } = await sharing.createShareLink(acme, "user-1", { kind: "feed", label: "Sheets", expiresInDays: 30 });
		expect(url).toMatch(/\/api\/feed\/mzf_.+\.csv$/);
		const csv = await sharing.readFeed(tokenOf(url), "csv", 30, NOW);
		expect(csv.status).toBe("ok");
		if (csv.status !== "ok") return;
		const lines = csv.body.trim().split("\r\n");
		expect(lines[0]).toBe("date,model,answers,visibility,mentions,citations,share_of_voice,sentiment");
		expect(lines.slice(1)).toEqual([
			"2026-12-05,chatgpt,1,1,1,0,0.5,",
			"2026-12-06,chatgpt,1,0,0,0,0,",
			"2026-12-07,chatgpt,1,1,1,0,0.5,",
		]);
		const json = await sharing.readFeed(tokenOf(url), "json", 30, NOW);
		expect(json.status === "ok" && JSON.parse(json.body).data).toHaveLength(3);
	});

	it("stops answering once revoked, even from its cache", async () => {
		const { url, link } = await sharing.createShareLink(acme, "user-1", {
			kind: "feed",
			label: "Gone",
			expiresInDays: null,
		});
		expect((await sharing.readFeed(tokenOf(url), "csv", 30, NOW)).status).toBe("ok");
		await sharing.revokeShareLink(acme, link.id);
		expect((await sharing.readFeed(tokenOf(url), "csv", 30, NOW)).status).toBe("not-found");
	});

	it("limits how often one link is read", async () => {
		const { url } = await sharing.createShareLink(acme, "user-1", { kind: "feed", label: "Busy", expiresInDays: null });
		const statuses: string[] = [];
		for (let i = 0; i < 31; i++) statuses.push((await sharing.readFeed(tokenOf(url), "csv", 30, NOW)).status);
		expect(statuses.slice(0, 30).every((status) => status === "ok")).toBe(true);
		expect(statuses[30]).toBe("rate-limited");
	});
});

describe("scheduled client reports", () => {
	const fakePdf = async () => ({ bytes: new Uint8Array([37, 80, 68, 70]), filename: "acme-rapport-ia.pdf" });

	it("sends the due report to each recipient, skips who left, logs it and moves to the next date", async () => {
		await agency.saveReportSchedule(
			acme,
			{ enabled: true, frequency: "weekly", locale: "fr", recipients: ["Client@Example.com", "gone@example.com"] },
			new Date("2026-12-06T09:00:00Z"),
		);
		await agency.unsubscribeRecipient(acme, "gone@example.com");
		const sent: (EmailContent & { to: string })[] = [];
		const send = async (to: string, content: EmailContent) => {
			sent.push({ ...content, to });
		};

		const result = await runDueClientReports({ now: NOW, send, build: fakePdf, appUrl: "https://app.example" });
		expect(result).toMatchObject({ schedules: 1, sent: 1, skipped: 1, failed: 0 });
		expect(sent).toHaveLength(1);
		expect(sent[0].to).toBe("client@example.com");
		expect(sent[0].attachments).toHaveLength(1);
		expect(sent[0].html).toMatch(/https:\/\/app\.example\/partage\/mzd_/);
		const unsubscribe = new URL(/<(.+)>/.exec(sent[0].headers?.["List-Unsubscribe"] ?? "")?.[1] ?? "");
		expect(agency.verifyReportUnsubscribe(unsubscribe.searchParams.get("token") ?? "")).toEqual({
			brandId: acme,
			email: "client@example.com",
		});

		const shareToken = /partage\/(mzd_[A-Za-z0-9_-]+)/.exec(sent[0].html)?.[1] ?? "";
		expect((await sharing.readSharedDashboard(shareToken, 7, NOW)).status).toBe("ok");

		const history = await agency.listDeliveries(acme);
		expect(history.map((entry) => [entry.recipient, entry.status])).toEqual(
			expect.arrayContaining([
				["client@example.com", "sent"],
				["gone@example.com", "skipped"],
			]),
		);
		const schedule = await agency.readReportSchedule(acme);
		expect(schedule.nextSendAt).toBe("2026-12-14T07:10:00.000Z");
		expect(schedule.unsubscribed).toEqual(["gone@example.com"]);

		const again = await runDueClientReports({ now: LATER, send, build: fakePdf, appUrl: "https://app.example" });
		expect(again.schedules).toBe(0);
		expect(sent).toHaveLength(1);
	});

	it("reuses the report's dashboard link from one send to the next", async () => {
		const first = await agency.reportShareToken(acme, NOW);
		expect(await agency.reportShareToken(acme, NOW)).toBe(first);
	});

	it("logs a failed send without stopping the others", async () => {
		const result = await sendClientReport(acme, {
			kind: "test",
			recipients: ["a@example.com", "b@example.com"],
			frequency: "monthly",
			locale: "en",
			now: NOW,
			build: fakePdf,
			send: async (to) => {
				if (to === "a@example.com") throw new Error("mailbox full");
			},
		});
		expect(result).toEqual({ sent: 1, failed: 1, skipped: 0 });
		const failed = (await agency.listDeliveries(acme)).find((entry) => entry.recipient === "a@example.com");
		expect(failed).toMatchObject({ status: "failed", kind: "test", periodDays: 30 });
		expect(failed?.error).toContain("référence");
		expect(failed?.error).not.toContain("mailbox full");
	});
});

describe("free plan", () => {
	it("is taken once per person, and gives the org Free entitlements in cloud", async () => {
		vi.stubEnv("DEPLOYMENT_MODE", "cloud");
		const { getOrgEntitlements } = await import("@workspace/lib/entitlements");
		try {
			expect((await getOrgEntitlements(acme)).standing).toBe("none");
			expect(await agency.freePlanAvailable(other, "user-free")).toBe(true);
			expect(await agency.activateFreePlan(acme, "user-free")).toEqual({ ok: true });
			// The plan picker can say so before the click.
			expect(await agency.freePlanAvailable(other, "user-free")).toBe(false);
			expect(await agency.freePlanAvailable(acme, "user-free")).toBe(true);
			const entitlements = await getOrgEntitlements(acme);
			expect(entitlements).toMatchObject({ planKey: "free", maxBrands: 1, platformMenu: ["chatgpt"] });
			expect(await agency.activateFreePlan(acme, "user-free")).toEqual({ ok: false, reason: "has-plan" });
			expect(await agency.activateFreePlan(other, "user-free")).toEqual({ ok: false, reason: "already-used" });
			// Sharing is not part of the free plan.
			await expect(
				sharing.createShareLink(acme, "user-free", { kind: "dashboard", label: "x", expiresInDays: null }),
			).rejects.toThrow();
		} finally {
			vi.stubEnv("DEPLOYMENT_MODE", "local");
		}
	});
});
