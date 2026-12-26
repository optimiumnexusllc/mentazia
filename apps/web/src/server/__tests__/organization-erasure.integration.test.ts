import { randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brands, member, organization, user } from "@workspace/lib/db/schema";
import { publicToolCounters } from "@workspace/lib/db/schema-public-tools";
import { securityEvents } from "@workspace/lib/db/schema-security";
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type ErasureRequester, eraseOrganizationAs } from "@/server/organization-erasure-core";

const TAG_CHARS = 8;
const tag = randomUUID().slice(0, TAG_CHARS);
const NOW = new Date();
const MINUTE_MS = 60_000;
const STALE_MINUTES = 11;
const STALE_SESSION_MS = STALE_MINUTES * MINUTE_MS;
const ADMIN = `erase-admin-${tag}`;
const MEMBER = `erase-member-${tag}`;
const GUESSER = `erase-guesser-${tag}`;
const MAX_GUESSES = 5;
const orgIds: string[] = [];
let orgId = "";

const deps = { selfService: true, cancelStripeSubscription: null, now: () => NOW };

function requester(userId: string, overrides: Partial<ErasureRequester> = {}): ErasureRequester {
	return {
		userId,
		email: `${userId}@example.com`,
		isPlatformAdmin: false,
		impersonated: false,
		sessionCreatedAt: NOW,
		checkPassword: async (password) => {
			if (!password) return "absent";
			return password === "right" ? "ok" : "wrong";
		},
		ipAddress: "192.0.2.1",
		userAgent: "erasure-test",
		...overrides,
	};
}

const input = (confirmation: string, password?: string) => ({
	organizationId: orgId,
	confirmation,
	password,
	as: "owner" as const,
});

beforeEach(async () => {
	orgId = `erase-org-${randomUUID().slice(0, TAG_CHARS)}`;
	orgIds.push(orgId);
	await db.insert(organization).values({ id: orgId, name: "Acme Studio", slug: orgId, createdAt: NOW });
	await db
		.insert(brands)
		.values({ id: `${orgId}-b`, organizationId: orgId, name: "Acme", website: "https://acme.example" });
	await db.insert(member).values([
		{ id: `${orgId}-a`, organizationId: orgId, userId: ADMIN, role: "admin", createdAt: NOW },
		{ id: `${orgId}-m`, organizationId: orgId, userId: MEMBER, role: "member", createdAt: NOW },
	]);
});

afterAll(async () => {
	await db.delete(brands).where(inArray(brands.organizationId, orgIds));
	await db.delete(organization).where(inArray(organization.id, orgIds));
	await db.delete(securityEvents).where(inArray(securityEvents.organizationId, orgIds));
	await db.delete(publicToolCounters).where(like(publicToolCounters.key, `org-erase-reauth:%${tag}`));
	await db.delete(user).where(inArray(user.id, [ADMIN, MEMBER, GUESSER]));
});

await db.insert(user).values([
	{ id: ADMIN, name: "Admin", email: `${ADMIN}@example.com`, emailVerified: true },
	{ id: MEMBER, name: "Member", email: `${MEMBER}@example.com`, emailVerified: true },
	{ id: GUESSER, name: "Guesser", email: `${GUESSER}@example.com`, emailVerified: true },
]);

async function stillThere(): Promise<boolean> {
	return (await db.select().from(organization).where(eq(organization.id, orgId))).length === 1;
}

describe("erasing an organization from the app", () => {
	it("refuses members who aren't its admins, impersonated sessions and deployments without self-service", async () => {
		expect(await eraseOrganizationAs(requester(MEMBER), input("Acme Studio", "right"), deps)).toEqual({
			ok: false,
			refusal: "forbidden",
		});
		expect(
			await eraseOrganizationAs(requester(ADMIN, { impersonated: true }), input("Acme Studio", "right"), deps),
		).toEqual({ ok: false, refusal: "impersonated" });
		expect(
			await eraseOrganizationAs(requester(ADMIN), input("Acme Studio", "right"), { ...deps, selfService: false }),
		).toEqual({ ok: false, refusal: "self-service-off" });
		expect(await stillThere()).toBe(true);
	});

	it("wants the exact name and the password, or a fresh sign-in without one", async () => {
		const refusal = async (confirmation: string, password?: string, overrides: Partial<ErasureRequester> = {}) => {
			const outcome = await eraseOrganizationAs(requester(ADMIN, overrides), input(confirmation, password), deps);
			return outcome.ok ? null : outcome.refusal;
		};
		expect(await refusal("acme studio", "right")).toBe("confirmation");
		expect(await refusal("Acme Studio")).toBe("password-required");
		expect(await refusal("Acme Studio", "wrong")).toBe("password-wrong");
		expect(
			await refusal("Acme Studio", undefined, {
				checkPassword: async () => "no-credential",
				sessionCreatedAt: new Date(NOW.getTime() - STALE_SESSION_MS),
			}),
		).toBe("stale-session");
		expect(await stillThere()).toBe(true);
	});

	it("logs every wrong password and stops checking after five in a row", async () => {
		await db
			.insert(member)
			.values({ id: `${orgId}-g`, organizationId: orgId, userId: GUESSER, role: "admin", createdAt: NOW });
		const attempt = async (password: string) => {
			const outcome = await eraseOrganizationAs(requester(GUESSER), input("Acme Studio", password), deps);
			return outcome.ok ? "erased" : outcome.refusal;
		};
		const wrong = await Array.from({ length: MAX_GUESSES }).reduce<Promise<string[]>>(
			async (done) => [...(await done), await attempt("wrong")],
			Promise.resolve([]),
		);
		expect(wrong).toEqual(Array(MAX_GUESSES).fill("password-wrong"));
		const failures = () =>
			db
				.select()
				.from(securityEvents)
				.where(and(eq(securityEvents.actorUserId, GUESSER), eq(securityEvents.action, "org.erase_reauth_failed")));
		expect(await failures()).toHaveLength(MAX_GUESSES);
		expect((await failures())[0]).toMatchObject({ outcome: "failure", organizationId: orgId, ipAddress: "192.0.2.1" });

		expect(await attempt("right")).toBe("too-many-attempts");
		expect(await stillThere()).toBe(true);
	});

	it("erases it for its admin, and logs it", async () => {
		const outcome = await eraseOrganizationAs(requester(ADMIN), input(" Acme Studio ", "right"), deps);
		expect(outcome).toMatchObject({ ok: true, summary: { brands: 1 } });
		expect(await stillThere()).toBe(false);
		const [event] = await db.select().from(securityEvents).where(eq(securityEvents.organizationId, orgId));
		expect(event).toMatchObject({ action: "org.erased", actorUserId: ADMIN, ipAddress: "192.0.2.1" });
	});

	it("lets an instance administrator who isn't a member erase it without a password", async () => {
		const outsider = requester(`instance-admin-${tag}`, { isPlatformAdmin: true });
		const asAdmin = { organizationId: orgId, confirmation: "Acme Studio", as: "platform-admin" as const };
		expect(await eraseOrganizationAs(requester(ADMIN), asAdmin, deps)).toEqual({ ok: false, refusal: "forbidden" });
		expect(await eraseOrganizationAs(outsider, asAdmin, deps)).toMatchObject({ ok: true });
		expect(await stillThere()).toBe(false);
	});
});
