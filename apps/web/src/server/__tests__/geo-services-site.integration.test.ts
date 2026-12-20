import { db } from "@workspace/lib/db/db";
import { geoServiceRequests } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@workspace/deployment/email", () => ({ sendEmail: async () => undefined }));
vi.mock("@workspace/deployment/service-email", async (importOriginal) => ({
	...(await importOriginal<typeof import("@workspace/deployment/service-email")>()),
	serviceRequestReceivedEmail: () => {
		throw new Error("template failed");
	},
}));

const { createSiteRequest } = await import("@/server/geo-services");

const EMAIL = "notify-fails@site-request.example";

afterAll(async () => {
	await db.delete(geoServiceRequests).where(eq(geoServiceRequests.contactEmail, EMAIL));
});

describe("a quote from the public site", () => {
	it("counts as sent once recorded, even when telling people about it fails", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const { id, confirmed } = await createSiteRequest({
			offer: "growth",
			contactName: "Awa",
			contactEmail: EMAIL,
			contactPhone: "",
			company: "Acme",
			website: "",
			country: "",
			interests: [],
			message: "",
			locale: "fr",
		});
		const [row] = await db.select().from(geoServiceRequests).where(eq(geoServiceRequests.id, id));
		expect(row?.contactEmail).toBe(EMAIL);
		expect(confirmed).toBe(false);
		expect(logged).toHaveBeenCalled();
		logged.mockRestore();
	});
});
