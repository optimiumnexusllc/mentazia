import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createOrUpdateQueue } from "./queues";

const boss = new PgBoss({ connectionString: process.env.DATABASE_URL, schema: "pgboss_queue_test", supervise: false });

beforeAll(async () => {
	await boss.start();
});

afterAll(async () => {
	await boss.stop({ graceful: false });
});

describe("createOrUpdateQueue", () => {
	it("applies a changed retry policy to a queue that already exists, whatever its policy", async () => {
		const name = `queue-policy-${Date.now()}`;
		await boss.createQueue(name, { policy: "stately", retryLimit: 0, expireInSeconds: 60 });
		await createOrUpdateQueue(boss, name, { policy: "stately", retryLimit: 3, expireInSeconds: 120 });
		const queue = await boss.getQueue(name);
		expect(queue?.retryLimit).toBe(3);
		expect(queue?.expireInSeconds).toBe(120);
	});

	it("keeps going and says so when the policy differs", async () => {
		const name = `queue-mismatch-${Date.now()}`;
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		await boss.createQueue(name, { policy: "standard" });
		await createOrUpdateQueue(boss, name, { policy: "stately", retryLimit: 1 });
		expect((await boss.getQueue(name))?.retryLimit).toBe(1);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("stately"));
	});
});
