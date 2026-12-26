/**
 * The security hardening at the server functions: who issued an API key and
 * for how long, free resources only for a proven address, the instance-admin
 * guard, and the reads that used to write or say too much.
 */
import { createCipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { brands, member, organization, session, user } from "@workspace/lib/db/schema";
import { agentSettings } from "@workspace/lib/db/schema-agentic";
import { apiKeyOwners, mfaSessions, securityEvents } from "@workspace/lib/db/schema-security";
import { setMemberBrandScopes } from "@workspace/lib/portfolio";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("APP_URL", "http://localhost:3000");
vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-integration-secret-0002");
vi.stubEnv("DEPLOYMENT_MODE", "local");

type Handler = (input: { data: unknown }) => Promise<unknown>;
const request = vi.hoisted(() => ({ method: "POST", cookie: "" }));

vi.mock("@tanstack/react-start", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@tanstack/react-start")>();
	// The validator runs, as Start runs it, so its defaults and bounds are part of what is tested.
	function builder() {
		let schema: { parse: (value: unknown) => unknown } | undefined;
		const self = {
			validator: (value: typeof schema) => {
				schema = value;
				return self;
			},
			handler: (handler: Handler) => async (input?: { data: unknown }) =>
				handler({ data: schema ? schema.parse(input?.data) : input?.data }),
		};
		return self;
	}
	return { ...actual, createServerFn: () => builder() };
});
vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => new Request("http://localhost/_serverFn/x", { method: request.method }),
	getRequestHeaders: () => new Headers({ cookie: request.cookie }),
	getCookie: () => undefined,
	setCookie: () => undefined,
}));
vi.mock("@/lib/auth/server", async () => {
	const { createAuth } = await import("@workspace/lib/auth/server");
	return { auth: createAuth() };
});
vi.mock("@workspace/deployment", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@workspace/deployment")>();
	return {
		...actual,
		getDeployment: () => {
			const deployment = actual.getDeployment();
			return {
				...deployment,
				features: { ...deployment.features, billing: true, canCreateOrganizations: true, readOnly: false },
			};
		},
	};
});

const { auth } = await import("@/lib/auth/server");
const { createApiKeyFn, listApiKeysFn, revokeApiKeyFn } = await import("@/server/api-keys");
const { activateFreePlanFn } = await import("@/server/free-plan-fn");
const { createOrganizationFn } = await import("@/server/organizations");
const { listAdminUsersFn } = await import("@/server/admin");
const { disconnectSearchEngineFn } = await import("@/server/search-engines-fn");
const { getAgentsPageFn } = await import("@/server/agentic-fn");
const { getEnvValidationStateFn } = await import("@/server/config");
const { getInstanceStatusFn } = await import("@/server/instance-fn");
const { Route: caseStudyRoute } = await import("@/routes/api/case-studies/$id");

const TAG_CHARS = 8;
const DAY_MS = 86_400_000;
const DEFAULT_EXPIRY_DAYS = 365;
const DAYS_SLACK = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const tag = randomUUID().slice(0, TAG_CHARS);
const ORG = `org-sec-${tag}`;
const BRAND = `brand-sec-${tag}`;
const PASSWORD = `pw-${randomUUID()}`;
const userIds: string[] = [];

/** A value as the first version of secret-box wrote it, before key ids and column binding. */
function sealedV1(plain: string, secret: string): string {
	const key = Buffer.from(hkdfSync("sha256", secret, "mentazia-secret-box", "stored-credentials", KEY_BYTES));
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	return ["v1", iv, cipher.getAuthTag(), data]
		.map((part) => (typeof part === "string" ? part : part.toString("base64url")))
		.join(".");
}

async function signUp(label: string): Promise<{ id: string; email: string; cookie: string }> {
	const email = `${label}-${tag}@example.com`;
	const { headers, response } = await auth.api.signUpEmail({
		body: { email, password: PASSWORD, name: label },
		returnHeaders: true,
	});
	userIds.push(response.user.id);
	const cookie = (headers.get("set-cookie") ?? "").split(";")[0] ?? "";
	return { id: response.user.id, email, cookie };
}

function as(person: { cookie: string }, method = "POST"): void {
	request.cookie = person.cookie;
	request.method = method;
}

async function failure(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		return "accepted";
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

// The refusal of an unverified address, in either language: matches "Vérifiez d’abord…" and "Verify your…".
// https://regex101.com/?regex=V%C3%A9rifiez%7CVerify
const UNVERIFIED = /Vérifiez|Verify/;
// What the browser may see of a failed query: matches "select", "OFFSET" or the parameter; not "Une erreur interne".
// https://regex101.com/?regex=select%7Csecret-param%7COFFSET&flags=i
const SQL_LEAK = /select|secret-param|OFFSET/i;

let admin: { id: string; email: string; cookie: string };
let client: { id: string; email: string; cookie: string };

beforeAll(async () => {
	admin = await signUp("org-admin");
	client = await signUp("org-client");
	await db.insert(organization).values({ id: ORG, name: "Security", slug: ORG, createdAt: new Date() });
	await db.insert(member).values([
		{ id: `m-admin-${tag}`, organizationId: ORG, userId: admin.id, role: "admin", createdAt: new Date() },
		{ id: `m-client-${tag}`, organizationId: ORG, userId: client.id, role: "client", createdAt: new Date() },
	]);
	await db
		.insert(brands)
		.values({ id: BRAND, organizationId: ORG, name: "Brand", website: "https://brand.example", onboarded: true });
	await setMemberBrandScopes(ORG, `m-client-${tag}`, [BRAND]);
});

afterAll(async () => {
	await db.delete(brands).where(eq(brands.id, BRAND));
	await db.delete(organization).where(eq(organization.id, ORG));
	await db.delete(user).where(inArray(user.id, userIds));
	vi.unstubAllEnvs();
});

describe("organization API keys", () => {
	it("record who issued them, expire in a year by default, and show both on the key page", async () => {
		as(admin);
		const { summary } = await createApiKeyFn({
			data: { organizationId: ORG, name: "Reporting", access: "read" },
		} as never);
		const [owner] = await db.select().from(apiKeyOwners).where(eq(apiKeyOwners.keyId, summary.id));
		expect(owner).toMatchObject({ createdByUserId: admin.id, needsReview: false });

		const days = (new Date(summary.expiresAt ?? 0).getTime() - Date.now()) / DAY_MS;
		expect(Math.abs(days - DEFAULT_EXPIRY_DAYS)).toBeLessThan(DAYS_SLACK);

		as(admin, "GET");
		const page = await listApiKeysFn({ data: { organizationId: ORG } });
		expect(page.keys.find((key) => key.id === summary.id)).toMatchObject({
			createdBy: admin.email,
			needsReview: false,
		});
		const created = await db
			.select()
			.from(securityEvents)
			.where(and(eq(securityEvents.action, "api_key.created"), eq(securityEvents.targetId, summary.id)));
		expect(created).toHaveLength(1);
		expect(JSON.stringify(created)).not.toContain("elmo_");

		as(admin);
		await revokeApiKeyFn({ data: { organizationId: ORG, keyId: summary.id } });
		const [revoked] = await db.select().from(apiKeyOwners).where(eq(apiKeyOwners.keyId, summary.id));
		expect(revoked?.revokedAt).not.toBeNull();
		const revocations = await db
			.select()
			.from(securityEvents)
			.where(and(eq(securityEvents.action, "api_key.revoked"), eq(securityEvents.actorUserId, admin.id)));
		expect(revocations).toHaveLength(1);
	});
});

describe("free resources", () => {
	it("are refused to an address its owner has not verified", async () => {
		as(admin);
		expect(await failure(activateFreePlanFn({ data: { organizationId: ORG } }))).toMatch(UNVERIFIED);
		expect(await failure(createOrganizationFn({ data: { name: "Another" } }))).toMatch(UNVERIFIED);
	});

	it("are no longer refused for the address once it is verified", async () => {
		await db.update(user).set({ emailVerified: true }).where(eq(user.id, admin.id));
		as(admin);
		expect(await failure(activateFreePlanFn({ data: { organizationId: ORG } }))).not.toMatch(UNVERIFIED);
	});
});

describe("the instance-admin guard", () => {
	let platformAdmin: { id: string; email: string; cookie: string };

	beforeAll(async () => {
		platformAdmin = await signUp("console-admin");
		await db.update(user).set({ role: "admin" }).where(eq(user.id, platformAdmin.id));
	});

	it("refuses an admin without a second factor, then one whose session has not passed it", async () => {
		as(platformAdmin, "GET");
		expect(await failure(listAdminUsersFn({ data: { search: "", page: 0 } }))).toContain("second factor");
		await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, platformAdmin.id));
		expect(await failure(listAdminUsersFn({ data: { search: "", page: 0 } }))).toContain("second factor");
	});

	it("opens once the session passed it, and closes as soon as the role is taken away", async () => {
		const [row] = await db.select({ id: session.id }).from(session).where(eq(session.userId, platformAdmin.id));
		await db.insert(mfaSessions).values({ sessionId: row?.id ?? "", userId: platformAdmin.id });
		as(platformAdmin, "GET");
		expect(await failure(listAdminUsersFn({ data: { search: "", page: 0 } }))).toBe("accepted");
		await db.update(user).set({ role: "user" }).where(eq(user.id, platformAdmin.id));
		expect(await failure(listAdminUsersFn({ data: { search: "", page: 0 } }))).toContain("Admin access required");
	});
});

describe("instance-admin reads outside the admin server functions", () => {
	let unconfirmed: { id: string; email: string; cookie: string };
	const STUDY = randomUUID();
	type RouteHandler = (input: { request: Request; params: Record<string, string> }) => Promise<Response>;
	const getStudy = (caseStudyRoute.options.server as unknown as { handlers: { GET: RouteHandler } }).handlers.GET;

	beforeAll(async () => {
		unconfirmed = await signUp("unconfirmed-admin");
		await db.update(user).set({ role: "admin", twoFactorEnabled: true }).where(eq(user.id, unconfirmed.id));
		const { caseStudies } = await import("@workspace/lib/db/schema-proof");
		await db.insert(caseStudies).values({
			id: STUDY,
			brandId: BRAND,
			slug: `study-${tag}`,
			naming: "anonymized",
			displayName: "A brand",
			data: { actions: [] },
			generatedBy: admin.id,
		});
	});

	it("keep the instance status from an admin session that has not passed the second factor", async () => {
		as(unconfirmed, "GET");
		expect(await failure(getInstanceStatusFn({ data: undefined } as never))).toContain("second factor");
	});

	it("keep another tenant's case study from an admin session that has not passed the second factor", async () => {
		const response = await getStudy({
			request: new Request(`http://localhost/api/case-studies/${STUDY}`, { headers: { cookie: unconfirmed.cookie } }),
			params: { id: STUDY },
		});
		expect(response.status).toBe(404);
	});
});

describe("guards that were missing", () => {
	it("refuses a client turning IndexNow off, even sent as a GET", async () => {
		as(client, "GET");
		expect(await failure(disconnectSearchEngineFn({ data: { brandId: BRAND, engine: "indexnow" } }))).toContain(
			"lecture seule",
		);
	});

	it("lets a client open the agents page without creating its settings", async () => {
		as(client, "GET");
		const page = await getAgentsPageFn({ data: { brandId: BRAND } });
		expect(page).toEqual({ needsSetup: true, canSetUp: false });
		expect(await db.select().from(agentSettings).where(eq(agentSettings.brandId, BRAND))).toEqual([]);
	});

	it("tells an anonymous visitor of a production instance that settings are missing, not which", async () => {
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("DEPLOYMENT_MODE", "cloud");
		request.cookie = "";
		const state = await getEnvValidationStateFn({ data: undefined } as never);
		vi.stubEnv("NODE_ENV", "test");
		vi.stubEnv("DEPLOYMENT_MODE", "local");
		expect(state.missing).toEqual([]);
	});
});

describe("numbers sent to a server function", () => {
	it("are bounded, so a negative page or an endless limit is refused before any query", async () => {
		const { getPromptRunsFn } = await import("@/server/prompts");
		as(client, "GET");
		const promptId = randomUUID();
		const refused = await Promise.all(
			[{ page: -1 }, { page: 0 }, { limit: 5000 }, { limit: 0 }].map((bounds) =>
				failure(getPromptRunsFn({ data: { promptId, ...bounds } } as never)),
			),
		);
		expect(refused.every((message) => message.includes("too_small") || message.includes("too_big"))).toBe(true);
		expect(await failure(getPromptRunsFn({ data: { promptId: "not-a-uuid" } } as never))).toContain("uuid");
	});
});

describe("rotating BETTER_AUTH_SECRET", () => {
	it("keeps a customer's stored key readable, and reseal moves it under the new secret", async () => {
		const { openSecret } = await import("@workspace/lib/secret-box");
		const { SEALED } = await import("@workspace/lib/sealed-contexts");
		const { resealAllSecrets } = await import("@workspace/lib/security/reseal");
		const { brandSearchSettings } = await import("@workspace/lib/db/schema");
		const previous = "previous-secret-previous-secret-0003";
		await db.insert(brandSearchSettings).values({ brandId: BRAND, bingApiKey: sealedV1("bing-key", previous) });

		vi.stubEnv("BETTER_AUTH_SECRET_PREVIOUS", previous);
		const stored = async () =>
			(await db.select().from(brandSearchSettings).where(eq(brandSearchSettings.brandId, BRAND)))[0]?.bingApiKey ?? "";
		expect(openSecret(await stored(), SEALED.bingApiKey)).toBe("bing-key");
		const reports = await resealAllSecrets();
		expect(reports.find((report) => report.column.startsWith(SEALED.bingApiKey.context))?.resealed).toBeGreaterThan(0);
		vi.stubEnv("BETTER_AUTH_SECRET_PREVIOUS", "");

		expect((await stored()).startsWith("v2.")).toBe(true);
		expect(openSecret(await stored(), SEALED.bingApiKey)).toBe("bing-key");
	});
});

describe("database errors", () => {
	it("never reach the browser as SQL", async () => {
		const { toPublicError } = await import("@/lib/public-error");
		let error: unknown = null;
		try {
			await db.execute(sql`select ${"secret-param"}::text offset -1`);
		} catch (failed) {
			error = failed;
		}
		const outcome = toPublicError(error);
		expect(outcome.kind).toBe("replace");
		const shown = outcome.error as Error;
		expect(JSON.stringify({ ...shown, message: shown.message })).not.toMatch(SQL_LEAK);
	});
});
