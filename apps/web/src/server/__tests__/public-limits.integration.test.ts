import { db } from "@workspace/lib/db/db";
import { auditLeads, geoServiceRequests } from "@workspace/lib/db/schema";
import { publicToolCounters } from "@workspace/lib/db/schema-public-tools";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { like } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: string[] = [];
vi.mock("@workspace/deployment/email", () => ({
	sendEmail: async (to: string) => {
		sent.push(to);
	},
}));

const { HOUR_MS, hasRoom, takeSlot } = await import("@/server/public-limits");
const { runPublicAudit } = await import("@/server/site-audit");
const { runPublicAiCheck } = await import("@/server/ai-check");
const { submitPublicQuote } = await import("@/server/geo-services-public");
const { VisitorError } = await import("@/server/visitor-error");

const LIMIT = 2;
const SCORE = 70;
const PER_VISITOR = 5;
const SLOW_MS = 200;
const TIMEOUT_MS = 50;
const LEAD_DOMAIN = "limits-test.example";

function fakeAudit(url: string): SiteAuditResult {
	return {
		url: `https://${url}/`,
		finalUrl: `https://${url}/`,
		auditedAt: new Date().toISOString(),
		score: SCORE,
		grade: "C",
		checks: [],
		crawlers: [],
	};
}

async function countOf(key: string): Promise<number> {
	const rows = await db.select().from(publicToolCounters).where(like(publicToolCounters.key, key));
	return rows.reduce((sum, row) => sum + row.count, 0);
}

async function refusal(promise: Promise<unknown>): Promise<InstanceType<typeof VisitorError>> {
	const error = await promise.then(
		() => null,
		(cause: unknown) => cause,
	);
	expect(error).toBeInstanceOf(VisitorError);
	return error as InstanceType<typeof VisitorError>;
}

beforeEach(async () => {
	await db.delete(publicToolCounters);
	await db.delete(auditLeads).where(like(auditLeads.email, `%@${LEAD_DOMAIN}`));
	sent.length = 0;
});

describe("shared rate-limit counters", () => {
	it("count in the database, per key and per window", async () => {
		const now = new Date("2026-12-14T10:15:00Z");
		const limit = { key: "test:a", max: LIMIT, windowMs: HOUR_MS };
		expect(await takeSlot(limit, now)).toBe(true);
		expect(await takeSlot(limit, now)).toBe(true);
		expect(await hasRoom(limit, now)).toBe(false);
		expect(await takeSlot(limit, now)).toBe(false);
		expect(await countOf("test:a")).toBe(LIMIT);
		expect(await takeSlot({ ...limit, key: "test:b" }, now)).toBe(true);
		expect(await takeSlot(limit, new Date("2026-12-14T11:00:00Z"))).toBe(true);
		expect(await takeSlot({ ...limit, max: 0 }, now)).toBe(false);
	});
});

describe("public audit limits", () => {
	it("count IPv6 visitors by their /64", async () => {
		const audit = async (url: string) => fakeAudit(url);
		const inputs = Array.from({ length: PER_VISITOR }, (_, i) => ({
			url: "acme.example",
			email: `v${i}@${LEAD_DOMAIN}`,
			clientKey: `2001:db8:5:6::${i + 1}`,
		}));
		await Promise.all(inputs.map((input) => runPublicAudit(input, { audit })));
		const refused = await refusal(
			runPublicAudit({ ...inputs[0], email: `other@${LEAD_DOMAIN}`, clientKey: "2001:db8:5:6:ffff::9" }, { audit }),
		);
		expect(refused.status).toBe(VisitorError.TOO_MANY);
	});

	it("count an inbox once, whatever +tag it is written with", async () => {
		const audit = async (url: string) => fakeAudit(url);
		await Promise.all(
			Array.from({ length: PER_VISITOR }, (_, i) =>
				runPublicAudit(
					{ url: "acme.example", email: `awa+${i}@${LEAD_DOMAIN}`, clientKey: `198.51.100.${i}` },
					{ audit },
				),
			),
		);
		await refusal(
			runPublicAudit({ url: "acme.example", email: `awa@${LEAD_DOMAIN}`, clientKey: "198.51.100.200" }, { audit }),
		);
	});

	it("stop at the deployment-wide budget without spending the visitor's own allowance", async () => {
		const audit = async (url: string) => fakeAudit(url);
		await runPublicAudit(
			{ url: "a.example", email: `a@${LEAD_DOMAIN}`, clientKey: "192.0.2.1" },
			{ audit, limits: { perHour: 1 } },
		);
		const refused = await refusal(
			runPublicAudit(
				{ url: "b.example", email: `b@${LEAD_DOMAIN}`, clientKey: "192.0.2.2" },
				{ audit, limits: { perHour: 1 } },
			),
		);
		expect(refused.status).toBe(VisitorError.UNAVAILABLE);
		expect(await countOf("audit:ip:192.0.2.2")).toBe(0);
	});

	it("run a few audits at once at most, and give up on one that takes too long", async () => {
		let running = 0;
		let peak = 0;
		const slow = async (url: string) => {
			running++;
			peak = Math.max(peak, running);
			await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
			running--;
			return fakeAudit(url);
		};
		const limits = { concurrent: LIMIT, timeoutMs: TIMEOUT_MS };
		const runs = ["192.0.2.10", "192.0.2.11", "192.0.2.12"].map((clientKey) =>
			runPublicAudit({ url: "slow.example", email: `${clientKey}@${LEAD_DOMAIN}`, clientKey }, { audit: slow, limits }),
		);
		const settled = await Promise.allSettled(runs);
		const statuses = settled.map((one) => (one.status === "rejected" ? (one.reason as { status?: number }).status : 0));
		expect(statuses.sort()).toEqual([VisitorError.UNAVAILABLE, VisitorError.UNAVAILABLE, VisitorError.UNAVAILABLE]);
		expect(peak).toBeLessThanOrEqual(LIMIT);
		await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
		const after = await runPublicAudit(
			{ url: "a.example", email: `after@${LEAD_DOMAIN}`, clientKey: "192.0.2.13" },
			// What is checked here is that the places were freed; a 50 ms deadline on a busy CI runner is not.
			{ audit: async (url) => fakeAudit(url), limits: { concurrent: LIMIT, timeoutMs: 10_000 } },
		);
		expect(after.score).toBe(SCORE);
	});
});

describe("public AI check limits", () => {
	const targets = [{ provider: "stub", model: "chatgpt", webSearch: false }] as never;
	const run = async () => ({
		question: "q",
		brandName: "Acme",
		website: "",
		score: SCORE,
		engines: [],
		checkedAt: new Date().toISOString(),
	});
	const input = (clientKey: string) => ({
		brandName: "Acme",
		website: "",
		need: "banque",
		email: `${clientKey}@${LEAD_DOMAIN}`,
		clientKey,
	});

	it("share the daily budget across instances, and spend no visitor allowance once it is gone", async () => {
		await runPublicAiCheck(input("192.0.2.20"), { targets, run, dailyLimit: 1 });
		expect(await countOf("ai-check:all:day")).toBe(1);
		const refused = await refusal(runPublicAiCheck(input("192.0.2.21"), { targets, run, dailyLimit: 1 }));
		expect(refused.status).toBe(VisitorError.UNAVAILABLE);
		expect(await countOf("ai-check:ip:%")).toBe(1);
	});
});

describe("public quote limits", () => {
	const quote = (email: string) => ({
		offer: "growth",
		contactName: "Awa",
		contactEmail: email,
		contactPhone: "",
		company: "Acme",
		website: "",
		country: "",
		interests: [],
		message: "",
		hp: "",
	});

	it("send at most the daily number of confirmations to addresses typed in the form", async () => {
		const first = await submitPublicQuote(quote(`one@${LEAD_DOMAIN}`), "192.0.2.30", { confirmationsPerDay: 1 });
		const second = await submitPublicQuote(quote(`two@${LEAD_DOMAIN}`), "192.0.2.31", { confirmationsPerDay: 1 });
		expect([first.confirmed, second.confirmed]).toEqual([true, false]);
		expect(sent.filter((to) => to.endsWith(LEAD_DOMAIN))).toEqual([`one@${LEAD_DOMAIN}`]);
		const recorded = await db
			.select({ email: geoServiceRequests.contactEmail })
			.from(geoServiceRequests)
			.where(like(geoServiceRequests.contactEmail, `%@${LEAD_DOMAIN}`));
		expect(recorded).toHaveLength(LIMIT);
		await db.delete(geoServiceRequests).where(like(geoServiceRequests.contactEmail, `%@${LEAD_DOMAIN}`));
	});
});
