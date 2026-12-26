import { db } from "@workspace/lib/db/db";
import { clientReportDeliveries, clientReportSchedules } from "@workspace/lib/db/schema-agency";
import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const { runDueClientReports } = await import("@workspace/deployment/client-reports");

const NOW = new Date();
const brandIds: string[] = [];

afterAll(async () => {
	await db.delete(clientReportDeliveries).where(inArray(clientReportDeliveries.brandId, brandIds));
	await db.delete(clientReportSchedules).where(inArray(clientReportSchedules.brandId, brandIds));
	await Promise.all(brandIds.map(deleteBrand));
});

describe("scheduled client reports stopped mid-round", () => {
	it("leaves the schedules not yet reached due, for the next round to send", async () => {
		for (let i = 0; i < 3; i++) {
			const id = await createBrand({ name: `Client ${i + 1}` });
			brandIds.push(id);
			await db.insert(clientReportSchedules).values({
				brandId: id,
				recipients: ["client@example.com"],
				nextSendAt: new Date(NOW.getTime() - 60_000),
			});
		}
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		let builds = 0;
		// The second report never finishes building: the worker is stopped while it runs.
		const build = vi.fn(async () => {
			builds++;
			if (builds === 2) await new Promise<never>(() => undefined);
			return { bytes: new Uint8Array([37, 80, 68, 70]), filename: "rapport.pdf" };
		});

		void runDueClientReports({ now: NOW, send: async () => undefined, build, appUrl: "https://app.example" });
		await vi.waitFor(() => expect(builds).toBe(2), { timeout: 10_000 });

		const schedules = await db
			.select({ nextSendAt: clientReportSchedules.nextSendAt })
			.from(clientReportSchedules)
			.where(inArray(clientReportSchedules.brandId, brandIds));
		expect(schedules.filter((row) => row.nextSendAt.getTime() <= NOW.getTime())).toHaveLength(1);
	});
});
