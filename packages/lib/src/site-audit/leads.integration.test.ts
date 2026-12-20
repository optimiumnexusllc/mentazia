import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "../db/db";
import { auditLeads } from "../db/schema";
import { purgeAuditLeads } from "./leads";

const NOW = new Date("2026-12-20T12:00:00Z");
const DAY_MS = 86_400_000;
const ids = { expired: randomUUID(), justKept: randomUUID(), recent: randomUUID() };

afterAll(async () => {
	await db.delete(auditLeads).where(inArray(auditLeads.id, Object.values(ids)));
});

const lead = (id: string, createdAt: Date, kind = "audit") => ({
	id,
	kind,
	email: `${id}@example.com`,
	url: "https://example.com",
	score: 50,
	grade: "C",
	locale: "fr",
	result: {},
	createdAt,
});

describe("the free tools' leads", () => {
	it("are deleted after 24 months, and only then", async () => {
		await db
			.insert(auditLeads)
			.values([
				lead(ids.expired, new Date("2024-12-19T12:00:00Z"), "ai-check"),
				lead(ids.justKept, new Date(new Date("2024-12-20T12:00:00Z").getTime() + DAY_MS)),
				lead(ids.recent, new Date("2026-11-01T00:00:00Z")),
			]);
		expect(await purgeAuditLeads(NOW)).toBeGreaterThanOrEqual(1);
		const left = await db
			.select({ id: auditLeads.id })
			.from(auditLeads)
			.where(inArray(auditLeads.id, Object.values(ids)));
		expect(left.map((row) => row.id).sort()).toEqual([ids.justKept, ids.recent].sort());
	});
});
