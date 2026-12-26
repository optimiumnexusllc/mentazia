import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "./db/db";
import { brands, organization, rateLimit, session, usageEvents, user } from "./db/schema";
import { connectorEvents } from "./db/schema-cms";
import { demandApiCache } from "./db/schema-demand";
import { webhookDeliveries, webhookEndpoints, webhookEvents } from "./db/schema-portfolio";
import { purgeExpiredData, retentionPolicy } from "./retention";

const RUN = randomUUID().slice(0, 8);
const ORG = `org-retention-${RUN}`;
const USER = `user-retention-${RUN}`;
const NOW = new Date();
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
let endpointId = "";

beforeAll(async () => {
	await db.insert(organization).values({ id: ORG, name: ORG, slug: ORG, createdAt: NOW });
	await db.insert(brands).values({ id: ORG, organizationId: ORG, name: "Acme", website: "https://acme.example" });
	await db.insert(user).values({ id: USER, name: USER, email: `${USER}@example.test` });
	const [endpoint] = await db
		.insert(webhookEndpoints)
		.values({ organizationId: ORG, url: "https://hooks.example.com/x", secretSealed: "x", secretHint: "x" })
		.returning();
	endpointId = endpoint?.id ?? "";
});

afterAll(async () => {
	await db.delete(webhookEndpoints).where(eq(webhookEndpoints.organizationId, ORG));
	await db.delete(webhookEvents).where(eq(webhookEvents.organizationId, ORG));
	await db.delete(usageEvents).where(eq(usageEvents.organizationId, ORG));
	await db.delete(session).where(eq(session.userId, USER));
	await db.delete(rateLimit).where(inArray(rateLimit.key, [`old-${RUN}`, `new-${RUN}`]));
	await db.delete(demandApiCache).where(inArray(demandApiCache.key, [`old-${RUN}`, `new-${RUN}`]));
	await db.delete(brands).where(eq(brands.id, ORG));
	await db.delete(user).where(eq(user.id, USER));
	await db.delete(organization).where(eq(organization.id, ORG));
});

async function event(key: string, createdAt: Date, status: "succeeded" | "pending") {
	const [row] = await db
		.insert(webhookEvents)
		.values({ organizationId: ORG, type: "alert.created", dedupeKey: `${key}-${RUN}`, data: {}, createdAt })
		.returning();
	await db
		.insert(webhookDeliveries)
		.values({ endpointId, eventId: row?.id, eventType: "alert.created", status, createdAt });
	return row?.id ?? "";
}

describe("purgeExpiredData", () => {
	it("removes what is past its retention and keeps what screens still read", async () => {
		const oldDone = await event("old-done", ago(100), "succeeded");
		const oldPending = await event("old-pending", ago(100), "pending");
		const recent = await event("recent", ago(10), "succeeded");
		await db.insert(usageEvents).values([
			{ organizationId: ORG, brandId: ORG, eventType: "run", createdAt: ago(401) },
			{ organizationId: ORG, brandId: ORG, eventType: "run", createdAt: ago(30) },
		]);
		await db.insert(session).values([
			{ id: `s-old-${RUN}`, token: `t-old-${RUN}`, userId: USER, expiresAt: ago(8), updatedAt: NOW },
			{ id: `s-new-${RUN}`, token: `t-new-${RUN}`, userId: USER, expiresAt: ago(1), updatedAt: NOW },
		]);
		await db.insert(rateLimit).values([
			{ id: `rl-old-${RUN}`, key: `old-${RUN}`, count: 1, lastRequest: ago(2).getTime() },
			{ id: `rl-new-${RUN}`, key: `new-${RUN}`, count: 1, lastRequest: NOW.getTime() },
		]);
		await db.insert(connectorEvents).values([
			{ brandId: ORG, platform: "ghost", action: "sync", outcome: "ok", createdAt: ago(366) },
			{ brandId: ORG, platform: "ghost", action: "sync", outcome: "ok", createdAt: ago(10) },
		]);
		await db.insert(demandApiCache).values([
			{ key: `old-${RUN}`, payload: {}, fetchedAt: ago(29) },
			{ key: `new-${RUN}`, payload: {}, fetchedAt: ago(1) },
		]);

		const counts = await purgeExpiredData(NOW, retentionPolicy({}));
		expect(counts.webhookEvents).toBeGreaterThanOrEqual(1);

		const events = await db
			.select({ id: webhookEvents.id })
			.from(webhookEvents)
			.where(eq(webhookEvents.organizationId, ORG));
		expect(events.map((row) => row.id).sort()).toEqual([oldPending, recent].sort());
		expect(events.map((row) => row.id)).not.toContain(oldDone);
		const deliveries = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.endpointId, endpointId));
		expect(deliveries.map((row) => row.status).sort()).toEqual(["pending", "succeeded"]);
		expect(await db.select().from(usageEvents).where(eq(usageEvents.organizationId, ORG))).toHaveLength(1);
		expect((await db.select().from(session).where(eq(session.userId, USER))).map((row) => row.id)).toEqual([
			`s-new-${RUN}`,
		]);
		expect(
			(
				await db
					.select()
					.from(rateLimit)
					.where(inArray(rateLimit.key, [`old-${RUN}`, `new-${RUN}`]))
			).map((row) => row.key),
		).toEqual([`new-${RUN}`]);
		expect(await db.select().from(connectorEvents).where(eq(connectorEvents.brandId, ORG))).toHaveLength(1);
		expect(
			(
				await db
					.select()
					.from(demandApiCache)
					.where(inArray(demandApiCache.key, [`old-${RUN}`, `new-${RUN}`]))
			).map((row) => row.key),
		).toEqual([`new-${RUN}`]);
	});

	it("never lets a setting go below its floor", () => {
		expect(retentionPolicy({ RETENTION_USAGE_EVENTS_DAYS: "3", RETENTION_WEBHOOK_DAYS: "abc" })).toMatchObject({
			usageDays: 100,
			webhookDays: 90,
		});
	});
});

describe("the webhook purge's cascade", () => {
	it("finds an event's deliveries by index, not by reading the whole table", async () => {
		const rows = await db.execute<{ first: string }>(sql`
			select a.attname as first
			from pg_index i
			join pg_class t on t.oid = i.indrelid
			join pg_attribute a on a.attrelid = t.oid and a.attnum = i.indkey[0]
			where t.relname = 'webhook_deliveries'
		`);
		expect(rows.rows.map((row) => row.first)).toContain("event_id");
	});
});
