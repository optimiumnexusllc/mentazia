/**
 * The security hardening, through better-auth's own HTTP endpoints: identity
 * providers, password reset and change, the second factor and what instance
 * admins need it for, the security log, and API keys that die with their
 * issuer's right to hold them.
 */
import { randomUUID } from "node:crypto";
import { API_KEY_PREFIX } from "@workspace/config/constants";
import { db } from "@workspace/lib/db/db";
import { account, apikey, member, organization, session, twoFactor, user } from "@workspace/lib/db/schema";
import { apiKeyOwners, mfaSessions, securityEvents } from "@workspace/lib/db/schema-security";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SECRET = "integration-secret-integration-secret-0001";
vi.stubEnv("APP_URL", "http://localhost:3000");
vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
vi.stubEnv("DEPLOYMENT_MODE", "local");

const { createAuth } = await import("@workspace/lib/auth/server");
const { recordApiKeyOwner } = await import("@workspace/lib/security/api-key-owners");
const { currentTotpCode } = await import("@workspace/lib/test/totp");
const { resolveApiAuth } = await import("@/lib/auth/api-auth");
const { scopesToPermissions } = await import("@/lib/api/scopes");

const resetTokens = new Map<string, string>();
const auth = createAuth({
	sendResetPassword: async ({ user: target, token }) => {
		resetTokens.set(target.email, token);
	},
});

const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_UNAUTHORIZED = 401;
const HTTP_TOO_MANY_REQUESTS = 429;
const WRONG_CODES = 5;
const TAG_CHARS = 8;
const KEY_LIFETIME_SECONDS = 30 * 86_400;
const SIGNED_IN_TWICE = 2;
const MS_PER_SECOND = 1000;
const DAY_MS = 86_400_000;
const REMINDER_LEAD_MS = 7 * DAY_MS;
const RETENTION_DAYS = 90;
const tag = randomUUID().slice(0, TAG_CHARS);
// A cookie being cleared: matches "Max-Age=0", keeps "Max-Age=604800".
// https://regex101.com/?regex=max-age%3D0%5Cb&flags=i
const EXPIRED_COOKIE = /max-age=0\b/i;
const PASSWORD = `pw-${randomUUID()}`;
const userIds: string[] = [];
const orgIds: string[] = [];

type Jar = Map<string, string>;

function absorb(jar: Jar, response: Response): void {
	response.headers.getSetCookie().forEach((cookie) => {
		const [pair = "", ...attributes] = cookie.split(";");
		const index = pair.indexOf("=");
		const name = pair.slice(0, index).trim();
		const value = pair.slice(index + 1);
		const expired = attributes.some((attribute) => EXPIRED_COOKIE.test(attribute.trim())) || value === "";
		if (expired) jar.delete(name);
		else jar.set(name, value);
	});
}

function cookieHeader(jar: Jar): string {
	return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function call(
	jar: Jar,
	path: string,
	init: { method?: string; body?: unknown; using?: ReturnType<typeof createAuth> } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await (init.using ?? auth).handler(
		new Request(`http://localhost:3000/api/auth${path}`, {
			method: init.method ?? (init.body === undefined ? "GET" : "POST"),
			headers: {
				cookie: cookieHeader(jar),
				"content-type": "application/json",
				origin: "http://localhost:3000",
				"user-agent": "security-test",
			},
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
		}),
	);
	absorb(jar, response);
	const text = await response.text();
	return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

async function sessionOf(jar: Jar): Promise<unknown> {
	return (await call(jar, "/get-session?disableCookieCache=true")).body;
}

async function signUp(label: string): Promise<{ id: string; email: string; jar: Jar }> {
	const email = `${label}-${tag}@example.com`;
	const jar: Jar = new Map();
	const result = await call(jar, "/sign-up/email", { body: { email, password: PASSWORD, name: label } });
	const id = (result.body.user as { id: string }).id;
	userIds.push(id);
	return { id, email, jar };
}

async function signIn(email: string, password = PASSWORD): Promise<{ jar: Jar; body: Record<string, unknown> }> {
	const jar: Jar = new Map();
	const result = await call(jar, "/sign-in/email", { body: { email, password } });
	return { jar, body: result.body };
}

const totpCode = currentTotpCode;

async function enableTwoFactor(account: { id: string; jar: Jar }): Promise<void> {
	const enabled = await call(account.jar, "/two-factor/enable", { body: { password: PASSWORD } });
	expect(enabled.status).toBe(HTTP_OK);
	const verified = await call(account.jar, "/two-factor/verify-totp", { body: { code: await totpCode(account.id) } });
	expect(verified.status).toBe(HTTP_OK);
}

async function sessionIds(userId: string): Promise<string[]> {
	return (await db.select({ id: session.id }).from(session).where(eq(session.userId, userId))).map((row) => row.id);
}

async function events(action: string, filter: { actor?: string; target?: string } = {}) {
	return db
		.select()
		.from(securityEvents)
		.where(
			and(
				eq(securityEvents.action, action),
				filter.actor ? eq(securityEvents.actorUserId, filter.actor) : undefined,
				filter.target ? eq(securityEvents.targetId, filter.target) : undefined,
			),
		);
}

afterAll(async () => {
	await db.delete(organization).where(inArray(organization.id, orgIds));
	await db.delete(user).where(inArray(user.id, userIds));
	vi.unstubAllEnvs();
});

describe("identity providers", () => {
	it("are not served at all outside the white-label mode", async () => {
		const someone = await signUp("sso-cloud");
		const result = await call(someone.jar, "/sso/register", {
			body: { providerId: `evil-${tag}`, issuer: "https://idp.example", domain: "victim.example" },
		});
		expect(result.status).toBe(HTTP_NOT_FOUND);
	});

	it("cannot be registered by a user even where SSO is on", async () => {
		const whitelabel = createAuth({ sso: { defaultSSO: [] } });
		const someone = await signUp("sso-wl");
		const result = await call(someone.jar, "/sso/register", {
			using: whitelabel,
			body: {
				providerId: `evil-${tag}`,
				issuer: "https://idp.example",
				domain: "victim.example",
				oidcConfig: { clientId: "x", clientSecret: "y", skipDiscovery: true },
			},
		});
		expect(result.status).toBe(HTTP_FORBIDDEN);
	});
});

describe("passwords", () => {
	it("a reset signs every session out, the attacker's included", async () => {
		const victim = await signUp("reset");
		await signIn(victim.email);
		expect((await sessionIds(victim.id)).length).toBeGreaterThanOrEqual(SIGNED_IN_TWICE);

		await call(new Map(), "/request-password-reset", { body: { email: victim.email } });
		const token = resetTokens.get(victim.email);
		expect(token).toBeTruthy();
		const reset = await call(new Map(), "/reset-password", { body: { token, newPassword: `new-${PASSWORD}` } });
		expect(reset.status).toBe(HTTP_OK);

		expect(await sessionIds(victim.id)).toEqual([]);
		expect(await events("password.reset", { actor: victim.id })).toHaveLength(1);
	});

	it("a change signs the other sessions out even when the browser asks to keep them", async () => {
		const person = await signUp("change");
		const other = await signIn(person.email);
		const changed = await call(person.jar, "/change-password", {
			body: { currentPassword: PASSWORD, newPassword: `changed-${PASSWORD}`, revokeOtherSessions: false },
		});
		expect(changed.status).toBe(HTTP_OK);
		expect(await sessionIds(person.id)).toHaveLength(1);
		expect(await sessionOf(other.jar)).toBeNull();
		expect(await events("password.changed", { actor: person.id })).toHaveLength(1);
	});
});

describe("the security log of sign-ins", () => {
	it("records a failed sign-in by address and a successful one, never the password", async () => {
		const person = await signUp("signin");
		await signIn(person.email, "not-the-password");
		await signIn(person.email);

		const failed = await db.select().from(securityEvents).where(eq(securityEvents.actorEmail, person.email));
		const actions = failed.map((event) => event.action);
		expect(actions).toEqual(expect.arrayContaining(["auth.sign_in_failed", "auth.sign_in"]));
		expect(failed.find((event) => event.action === "auth.sign_in_failed")?.outcome).toBe("failure");
		expect(JSON.stringify(failed)).not.toContain("not-the-password");
		expect(JSON.stringify(failed)).not.toContain(PASSWORD);
	});
});

describe("the second factor of instance admins", () => {
	let admin: { id: string; email: string; jar: Jar };

	beforeAll(async () => {
		admin = await signUp("platform-admin");
		await db.update(user).set({ role: "admin" }).where(eq(user.id, admin.id));
		// The role is read from the session cookie's cache; a fresh sign-in carries it.
		admin.jar = (await signIn(admin.email)).jar;
	});

	it("keeps an admin without one out of the admin endpoints, impersonation included", async () => {
		const listed = await call(admin.jar, "/admin/list-users");
		expect(listed.status).toBe(HTTP_FORBIDDEN);
		expect(listed.body.code).toBe("ADMIN_TWO_FACTOR_REQUIRED");
		const target = await signUp("target");
		expect((await call(admin.jar, "/admin/impersonate-user", { body: { userId: target.id } })).status).toBe(
			HTTP_FORBIDDEN,
		);
	});

	it("opens them once enrolled, the session that proved the code being marked", async () => {
		await enableTwoFactor(admin);
		const current = (await call(admin.jar, "/get-session?disableCookieCache=true")).body.session as { id: string };
		expect(await db.select().from(mfaSessions).where(eq(mfaSessions.sessionId, current.id))).toHaveLength(1);
		expect((await call(admin.jar, "/admin/list-users")).status).toBe(HTTP_OK);
		expect(await events("two_factor.enabled", { actor: admin.id })).toHaveLength(1);
	});

	it("asks a session that signed in without the code (Google) to confirm one first", async () => {
		await db.delete(mfaSessions).where(eq(mfaSessions.userId, admin.id));
		expect((await call(admin.jar, "/admin/list-users")).status).toBe(HTTP_FORBIDDEN);
		const confirmed = await call(admin.jar, "/two-factor/verify-totp", { body: { code: await totpCode(admin.id) } });
		expect(confirmed.status).toBe(HTTP_OK);
		expect((await call(admin.jar, "/admin/list-users")).status).toBe(HTTP_OK);
	});

	it("does not let an admin turn it off", async () => {
		const disabled = await call(admin.jar, "/two-factor/disable", { body: { password: PASSWORD } });
		expect(disabled.status).toBe(HTTP_FORBIDDEN);
	});

	it("asks for the code after the password, and records the impersonation it then allows", async () => {
		const challenged = await signIn(admin.email);
		expect(challenged.body.twoFactorRedirect).toBe(true);
		expect((await call(challenged.jar, "/admin/list-users")).status).not.toBe(HTTP_OK);
		const verified = await call(challenged.jar, "/two-factor/verify-totp", {
			body: { code: await totpCode(admin.id) },
		});
		expect(verified.status).toBe(HTTP_OK);

		const target = await signUp("impersonated");
		expect((await call(challenged.jar, "/admin/impersonate-user", { body: { userId: target.id } })).status).toBe(
			HTTP_OK,
		);
		expect(await events("admin.impersonation_started", { actor: admin.id, target: target.id })).toHaveLength(1);
		expect((await call(challenged.jar, "/admin/stop-impersonating", { body: {} })).status).toBe(HTTP_OK);
		expect(await events("admin.impersonation_stopped", { actor: admin.id })).toHaveLength(1);
	});

	it("ends a session that keeps sending wrong codes", async () => {
		const { jar } = await signIn(admin.email);
		await call(jar, "/two-factor/verify-totp", { body: { code: await totpCode(admin.id) } });
		const before = (await sessionIds(admin.id)).length;
		await Array.from({ length: WRONG_CODES }).reduce<Promise<unknown>>(
			(previous) => previous.then(() => call(jar, "/two-factor/verify-totp", { body: { code: "000000" } })),
			Promise.resolve(),
		);
		expect((await sessionIds(admin.id)).length).toBeLessThan(before);
		expect(await sessionOf(jar)).toBeNull();
	});
});

describe("a session that never passed the second factor (a Google sign-in)", () => {
	async function googleOnly(label: string, role: "admin" | "user"): Promise<{ id: string; email: string; jar: Jar }> {
		const person = await signUp(label);
		await db.update(user).set({ role }).where(eq(user.id, person.id));
		const { jar } = await signIn(person.email);
		await db.delete(account).where(and(eq(account.userId, person.id), eq(account.providerId, "credential")));
		await db.insert(account).values({
			id: `google-${label}-${tag}`,
			accountId: `google-${label}-${tag}`,
			providerId: "google",
			userId: person.id,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		const enabled = await call(jar, "/two-factor/enable", { body: {} });
		expect(enabled.status).toBe(HTTP_OK);
		const verified = await call(jar, "/two-factor/verify-totp", { body: { code: await totpCode(person.id) } });
		expect(verified.status).toBe(HTTP_OK);
		await db.delete(mfaSessions).where(eq(mfaSessions.userId, person.id));
		return { ...person, jar };
	}

	async function factorRow(userId: string) {
		const [row] = await db.select().from(twoFactor).where(eq(twoFactor.userId, userId));
		return row;
	}

	it("cannot mint backup codes and then confirm itself with one", async () => {
		const admin = await googleOnly("google-admin-codes", "admin");
		const before = await factorRow(admin.id);
		const minted = await call(admin.jar, "/two-factor/generate-backup-codes", { body: {} });
		expect(minted.status).toBe(HTTP_FORBIDDEN);
		expect(minted.body.backupCodes).toBeUndefined();
		expect((await factorRow(admin.id))?.backupCodes).toBe(before?.backupCodes);
		expect((await call(admin.jar, "/admin/list-users")).status).toBe(HTTP_FORBIDDEN);
	});

	it("cannot read the authenticator secret", async () => {
		const admin = await googleOnly("google-admin-uri", "admin");
		const uri = await call(admin.jar, "/two-factor/get-totp-uri", { body: {} });
		expect(uri.status).toBe(HTTP_FORBIDDEN);
		expect(uri.body.totpURI).toBeUndefined();
	});

	it("cannot enroll a new factor over the existing one", async () => {
		const admin = await googleOnly("google-admin-enroll", "admin");
		const before = await factorRow(admin.id);
		const enrolled = await call(admin.jar, "/two-factor/enable", { body: {} });
		expect(enrolled.status).toBe(HTTP_FORBIDDEN);
		expect((await factorRow(admin.id))?.secret).toBe(before?.secret);
	});

	it("cannot turn off the second factor of an ordinary account", async () => {
		const person = await googleOnly("google-user-disable", "user");
		const disabled = await call(person.jar, "/two-factor/disable", { body: {} });
		expect(disabled.status).toBe(HTTP_FORBIDDEN);
		expect(await factorRow(person.id)).toBeDefined();
		const [row] = await db.select({ enabled: user.twoFactorEnabled }).from(user).where(eq(user.id, person.id));
		expect(row?.enabled).toBe(true);
	});

	it("manages the factor once it has confirmed a code from the existing one", async () => {
		const person = await googleOnly("google-user-confirmed", "user");
		const confirmed = await call(person.jar, "/two-factor/verify-totp", { body: { code: await totpCode(person.id) } });
		expect(confirmed.status).toBe(HTTP_OK);
		const minted = await call(person.jar, "/two-factor/generate-backup-codes", { body: {} });
		expect(minted.status).toBe(HTTP_OK);
		expect(minted.body.backupCodes).toHaveLength(10);
	});

	it("does not count a backup code of an enrollment it has not confirmed yet", async () => {
		const person = await signUp("pending-enrollment");
		const enrolled = await call(person.jar, "/two-factor/enable", { body: { password: PASSWORD } });
		const [code] = enrolled.body.backupCodes as string[];
		const used = await call(person.jar, "/two-factor/verify-backup-code", { body: { code } });
		expect(used.status).not.toBe(HTTP_OK);
		expect(await db.select().from(mfaSessions).where(eq(mfaSessions.userId, person.id))).toHaveLength(0);
	});

	it("stops confirming codes for the account after repeated failures, whatever the session", async () => {
		const person = await signUp("locked-out");
		const sessions = await Array.from({ length: WRONG_CODES + 1 }).reduce<Promise<Jar[]>>(
			async (collected) => [...(await collected), (await signIn(person.email)).jar],
			Promise.resolve([]),
		);
		await enableTwoFactor(person);
		await db.delete(mfaSessions).where(eq(mfaSessions.userId, person.id));
		const [last, ...guessing] = sessions;
		await guessing.reduce<Promise<unknown>>(
			(previous, jar) => previous.then(() => call(jar, "/two-factor/verify-totp", { body: { code: "000000" } })),
			Promise.resolve(),
		);
		const refused = await call(last ?? new Map(), "/two-factor/verify-totp", {
			body: { code: await totpCode(person.id) },
		});
		expect(refused.status).toBe(HTTP_TOO_MANY_REQUESTS);
		expect(await db.select().from(mfaSessions).where(eq(mfaSessions.userId, person.id))).toHaveLength(0);
	});
});

describe("organization API keys and their issuer", () => {
	const ORG = `org-keys-${tag}`;
	let owner: { id: string; email: string; jar: Jar };

	async function issue(issuer: { id: string; email: string }, label: string): Promise<{ id: string; key: string }> {
		const created = await auth.api.createApiKey({
			body: {
				name: label,
				organizationId: ORG,
				userId: issuer.id,
				prefix: API_KEY_PREFIX,
				permissions: scopesToPermissions(["read"]),
				expiresIn: KEY_LIFETIME_SECONDS,
			},
		});
		await recordApiKeyOwner({ keyId: created.id, organizationId: ORG, userId: issuer.id, email: issuer.email });
		return { id: created.id, key: created.key };
	}

	async function addAdmin(label: string) {
		const person = await signUp(label);
		await db.insert(member).values({
			id: `m-${label}-${tag}`,
			organizationId: ORG,
			userId: person.id,
			role: "admin",
			createdAt: new Date(),
		});
		return person;
	}

	function bearer(key: string): Request {
		return new Request("http://localhost/api/v1/me", { headers: { Authorization: `Bearer ${key}` } });
	}

	async function ownerRow(keyId: string) {
		const [row] = await db.select().from(apiKeyOwners).where(eq(apiKeyOwners.keyId, keyId));
		const [key] = await db.select({ enabled: apikey.enabled }).from(apikey).where(eq(apikey.id, keyId));
		return { reason: row?.revokedReason ?? null, enabled: key?.enabled };
	}

	beforeAll(async () => {
		orgIds.push(ORG);
		await db.insert(organization).values({ id: ORG, name: "Keys", slug: ORG, createdAt: new Date() });
		owner = await addAdmin("key-owner");
		await db
			.update(member)
			.set({ role: "owner" })
			.where(eq(member.id, `m-key-owner-${tag}`));
	});

	it("authenticate while their issuer is still an admin of the organization", async () => {
		const issuer = await addAdmin("issuer-ok");
		const { key } = await issue(issuer, "ok");
		expect(await resolveApiAuth(bearer(key))).toMatchObject({ auth: { kind: "organization", organizationId: ORG } });
	});

	it("are turned off when their issuer loses the admin role", async () => {
		const issuer = await addAdmin("issuer-demoted");
		const { id, key } = await issue(issuer, "demoted");
		const demoted = await call(owner.jar, "/organization/update-member-role", {
			body: { memberId: `m-issuer-demoted-${tag}`, role: "member", organizationId: ORG },
		});
		expect(demoted.status).toBe(HTTP_OK);
		expect(await ownerRow(id)).toEqual({ reason: "lost-admin-role", enabled: false });
		expect(await resolveApiAuth(bearer(key))).toMatchObject({ failure: { status: HTTP_UNAUTHORIZED } });
		expect(await events("api_key.auto_revoked", { target: id })).toHaveLength(1);
		expect(await events("org.member_role_changed", { actor: owner.id })).not.toHaveLength(0);
	});

	it("are turned off when their issuer is removed from the organization", async () => {
		const issuer = await addAdmin("issuer-removed");
		const { id } = await issue(issuer, "removed");
		const removed = await call(owner.jar, "/organization/remove-member", {
			body: { memberIdOrEmail: `m-issuer-removed-${tag}`, organizationId: ORG },
		});
		expect(removed.status).toBe(HTTP_OK);
		expect(await ownerRow(id)).toEqual({ reason: "left-organization", enabled: false });
	});

	it("stop authenticating however the issuer lost the role, even outside better-auth", async () => {
		const issuer = await addAdmin("issuer-direct");
		const { id, key } = await issue(issuer, "direct");
		await db
			.update(member)
			.set({ role: "client" })
			.where(eq(member.id, `m-issuer-direct-${tag}`));
		expect(await resolveApiAuth(bearer(key))).toMatchObject({ failure: { status: HTTP_UNAUTHORIZED } });
		expect(await ownerRow(id)).toEqual({ reason: "lost-admin-role", enabled: false });
	});

	it("are turned off when an instance admin bans their issuer", async () => {
		const issuer = await addAdmin("issuer-banned");
		const { id } = await issue(issuer, "banned");
		const admin = await signUp("banning-admin");
		await db.update(user).set({ role: "admin" }).where(eq(user.id, admin.id));
		const { jar } = await signIn(admin.email);
		await enableTwoFactor({ id: admin.id, jar });
		expect((await call(jar, "/admin/ban-user", { body: { userId: issuer.id } })).status).toBe(HTTP_OK);
		expect(await ownerRow(id)).toEqual({ reason: "banned", enabled: false });
		expect(await events("admin.user_banned", { actor: admin.id, target: issuer.id })).toHaveLength(1);
	});

	it("keep working when issued before issuers were recorded, flagged for review", async () => {
		const issuer = await addAdmin("issuer-legacy");
		const created = await auth.api.createApiKey({
			body: { name: "legacy", organizationId: ORG, userId: issuer.id, prefix: API_KEY_PREFIX },
		});
		await db.insert(apiKeyOwners).values({ keyId: created.id, organizationId: ORG, needsReview: true });
		await db.delete(member).where(eq(member.id, `m-issuer-legacy-${tag}`));
		expect(await resolveApiAuth(bearer(created.key))).toMatchObject({ auth: { kind: "organization" } });
	});

	it("are refused when nobody is on record as their issuer, and turned off", async () => {
		const issuer = await addAdmin("issuer-unknown");
		const created = await auth.api.createApiKey({
			body: { name: "unknown", organizationId: ORG, userId: issuer.id, prefix: API_KEY_PREFIX },
		});
		expect(await resolveApiAuth(bearer(created.key))).toMatchObject({ failure: { status: HTTP_UNAUTHORIZED } });
		expect(await ownerRow(created.id)).toEqual({ reason: "unknown-issuer", enabled: false });
	});

	it("remind their issuer before they expire, once", async () => {
		const { runSecurityMaintenance } = await import("@workspace/deployment/security-email");
		const issuer = await addAdmin("issuer-expiring");
		const { id } = await issue(issuer, "expiring");
		const sent: string[] = [];
		const send = async (to: string) => {
			sent.push(to);
		};
		const soon = new Date(Date.now() + KEY_LIFETIME_SECONDS * MS_PER_SECOND - REMINDER_LEAD_MS);

		await runSecurityMaintenance({ send, now: soon, appUrl: "https://app.example.com" });
		expect(sent).toContain(issuer.email);
		const first = sent.length;
		await runSecurityMaintenance({ send, now: soon, appUrl: "https://app.example.com" });
		expect(sent).toHaveLength(first);
		expect(await events("api_key.expiry_reminder_sent", { target: id })).toHaveLength(1);
	});
});

describe("the security log's retention", () => {
	it("drops events older than the retention, and only those", async () => {
		const { purgeSecurityEvents } = await import("@workspace/lib/security/audit");
		const old = `old-${tag}`;
		const recent = `recent-${tag}`;
		await db.insert(securityEvents).values([
			{ action: "auth.sign_in", targetId: old, createdAt: new Date(Date.now() - (RETENTION_DAYS + 1) * DAY_MS) },
			{ action: "auth.sign_in", targetId: recent },
		]);
		await purgeSecurityEvents(RETENTION_DAYS);
		const left = await db
			.select()
			.from(securityEvents)
			.where(inArray(securityEvents.targetId, [old, recent]));
		expect(left.map((event) => event.targetId)).toEqual([recent]);
	});
});

describe("the security log of organization invitations", () => {
	it("records an admin's invitation with the role it grants", async () => {
		const ORG = `org-invite-${tag}`;
		orgIds.push(ORG);
		await db.insert(organization).values({ id: ORG, name: "Invites", slug: ORG, createdAt: new Date() });
		const inviter = await signUp("inviter");
		await db.insert(member).values({
			id: `m-inviter-${tag}`,
			organizationId: ORG,
			userId: inviter.id,
			role: "admin",
			createdAt: new Date(),
		});
		const invited = await call(inviter.jar, "/organization/invite-member", {
			body: { email: `invitee-${tag}@example.com`, role: "admin", organizationId: ORG },
		});
		expect(invited.status).toBe(HTTP_OK);
		const logged = await events("org.member_invited", { actor: inviter.id });
		expect(logged).toHaveLength(1);
		expect(logged[0]).toMatchObject({ organizationId: ORG, details: { role: "admin" } });
	});
});
