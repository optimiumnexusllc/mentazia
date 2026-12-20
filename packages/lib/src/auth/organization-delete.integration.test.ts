import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "../db/db";
import { brands, member, organization, user } from "../db/schema";

vi.stubEnv("APP_URL", "http://localhost:3000");
vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-integration-secret-0002");

const { createAuth } = await import("./server");

const auth = createAuth();
const TAG_CHARS = 8;
const tag = randomUUID().slice(0, TAG_CHARS);
const HTTP_NOT_FOUND = 404;
const userIds: string[] = [];
const orgIds: string[] = [];

afterAll(async () => {
	await db.delete(brands).where(inArray(brands.organizationId, orgIds));
	await db.delete(organization).where(inArray(organization.id, orgIds));
	await db.delete(user).where(inArray(user.id, userIds));
});

async function call(cookie: string, path: string, body: unknown) {
	return auth.handler(
		new Request(`http://localhost:3000/api/auth${path}`, {
			method: "POST",
			headers: { cookie, "content-type": "application/json", origin: "http://localhost:3000" },
			body: JSON.stringify(body),
		}),
	);
}

describe("better-auth's organization delete route", () => {
	it("is closed, so an organization only goes through the erasure that keeps its payments", async () => {
		const email = `owner-${tag}@example.com`;
		const signUp = await call("", "/sign-up/email", { email, password: `pw-${randomUUID()}`, name: "Owner" });
		const cookie = signUp.headers
			.getSetCookie()
			.map((value) => value.split(";")[0])
			.join("; ");
		const userId = ((await signUp.json()) as { user: { id: string } }).user.id;
		userIds.push(userId);

		const orgId = `deletable-${tag}`;
		orgIds.push(orgId);
		await db.insert(organization).values({ id: orgId, name: "Deletable", slug: orgId, createdAt: new Date() });
		await db
			.insert(member)
			.values({ id: `m-${tag}`, organizationId: orgId, userId, role: "owner", createdAt: new Date() });

		const response = await call(cookie, "/organization/delete", { organizationId: orgId });
		expect(response.status).toBe(HTTP_NOT_FOUND);
		expect(await db.select().from(organization).where(eq(organization.id, orgId))).toHaveLength(1);
	});
});
