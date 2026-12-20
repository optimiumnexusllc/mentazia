import { randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brands, member, organization, user } from "@workspace/lib/db/schema";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("APP_URL", "http://localhost:3000");
vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-integration-secret");

const { createAuth } = await import("@workspace/lib/auth/server");
const { brandAccess, setMemberBrandScopes } = await import("@workspace/lib/portfolio");
const auth = createAuth();

const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const TAG_CHARS = 8;
const tag = randomUUID().slice(0, TAG_CHARS);
const ORG = `org-team-${tag}`;
const OTHER_ORG = `org-own-${tag}`;
const BRAND = `brand-team-${tag}`;
const PASSWORD = `pw-${randomUUID()}`;
const userIds: string[] = [];

async function signUp(label: string): Promise<{ id: string; cookie: string }> {
	const email = `${label}-${tag}@example.com`;
	const { headers, response } = await auth.api.signUpEmail({
		body: { email, password: PASSWORD, name: label },
		returnHeaders: true,
	});
	userIds.push(response.user.id);
	const cookie = (headers.get("set-cookie") ?? "").split(";")[0];
	return { id: response.user.id, cookie };
}

async function call(cookie: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<number> {
	const response = await auth.handler(
		new Request(`http://localhost:3000/api/auth${path}`, {
			method: init.method ?? "GET",
			headers: { cookie, "content-type": "application/json", origin: "http://localhost:3000" },
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
		}),
	);
	return response.status;
}

let admin: { id: string; cookie: string };
let client: { id: string; cookie: string };

beforeAll(async () => {
	admin = await signUp("admin");
	client = await signUp("client");
	await db.insert(organization).values([
		{ id: ORG, name: "Agency", slug: ORG, createdAt: new Date() },
		{ id: OTHER_ORG, name: "Own", slug: OTHER_ORG, createdAt: new Date() },
	]);
	await db.insert(member).values([
		{ id: `m-admin-${tag}`, organizationId: ORG, userId: admin.id, role: "admin", createdAt: new Date() },
		{ id: `m-client-${tag}`, organizationId: ORG, userId: client.id, role: "client", createdAt: new Date() },
		{ id: `m-own-${tag}`, organizationId: OTHER_ORG, userId: client.id, role: "owner", createdAt: new Date() },
	]);
	await db
		.insert(brands)
		.values({ id: BRAND, organizationId: ORG, name: "Client", website: "https://client.example", onboarded: true });
	await setMemberBrandScopes(ORG, `m-client-${tag}`, [BRAND]);
});

afterAll(async () => {
	await db.delete(brands).where(inArray(brands.id, [BRAND]));
	await db.delete(organization).where(inArray(organization.id, [ORG, OTHER_ORG]));
	await db.delete(user).where(inArray(user.id, userIds));
	vi.unstubAllEnvs();
});

describe("better-auth's organization endpoints and the client role", () => {
	const reads = [
		`/organization/list-members?organizationId=${ORG}`,
		`/organization/get-full-organization?organizationId=${ORG}`,
		`/organization/get-full-organization?organizationSlug=${ORG}`,
		`/organization/list-invitations?organizationId=${ORG}`,
		`/organization/get-active-member-role?organizationId=${ORG}`,
	];

	it("lets the agency's admin read its team", async () => {
		const statuses = await Promise.all(reads.map((path) => call(admin.cookie, path)));
		expect(statuses).toEqual(reads.map(() => HTTP_OK));
	});

	it("refuses a client every read of the team, by id, by slug or through the active organization", async () => {
		const statuses = await Promise.all(reads.map((path) => call(client.cookie, path)));
		expect(statuses).toEqual(reads.map(() => HTTP_FORBIDDEN));
		expect(
			await call(client.cookie, "/organization/set-active", { method: "POST", body: { organizationId: ORG } }),
		).toBe(HTTP_FORBIDDEN);
	});

	it("refuses a client who names a made-up id beside the agency's slug, whichever one the plugin reads", async () => {
		const mixed = [
			`/organization/get-full-organization?organizationId=made-up-${tag}&organizationSlug=${ORG}`,
			`/organization/list-members?organizationId=made-up-${tag}&organizationSlug=${ORG}`,
			`/organization/list-members?organizationId=${OTHER_ORG}&organizationSlug=${ORG}`,
			`/organization/get-full-organization?organizationId=${ORG}&organizationSlug=${OTHER_ORG}`,
		];
		const statuses = await Promise.all(mixed.map((path) => call(client.cookie, path)));
		expect(statuses).toEqual(mixed.map(() => HTTP_FORBIDDEN));
	});

	it("still refuses once the client's session has the agency as its active organization", async () => {
		await db.execute(`update session set active_organization_id = '${ORG}' where user_id = '${client.id}'`);
		expect(await call(client.cookie, "/organization/list-members")).toBe(HTTP_FORBIDDEN);
		expect(await call(client.cookie, "/organization/get-full-organization")).toBe(HTTP_FORBIDDEN);
		expect(await call(client.cookie, "/organization/get-active-member")).toBe(HTTP_FORBIDDEN);
	});

	it("leaves the client its own organizations and its own team", async () => {
		expect(await call(client.cookie, "/organization/list")).toBe(HTTP_OK);
		expect(await call(client.cookie, `/organization/list-members?organizationId=${OTHER_ORG}`)).toBe(HTTP_OK);
	});

	it("forgets a client's brands once its role changes, so a return to client opens nothing", async () => {
		expect(await brandAccess(client.id, BRAND)).toMatchObject({ readOnly: true });
		const role = (value: string) =>
			call(admin.cookie, "/organization/update-member-role", {
				method: "POST",
				body: { memberId: `m-client-${tag}`, role: value, organizationId: ORG },
			});
		expect(await role("member")).toBe(HTTP_OK);
		expect(await role("client")).toBe(HTTP_OK);
		expect(await brandAccess(client.id, BRAND)).toBeNull();
	});
});
