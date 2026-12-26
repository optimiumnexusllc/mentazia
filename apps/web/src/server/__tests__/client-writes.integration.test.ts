import { randomUUID } from "node:crypto";
import { runWithLocale } from "@workspace/i18n/server";
import { db } from "@workspace/lib/db/db";
import { brands, member, organization, user } from "@workspace/lib/db/schema";
import { setMemberBrandScopes } from "@workspace/lib/portfolio";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Every POST server function, called by a client of the agency with a GET
 * request: the method no longer protects anything, so only the explicit write
 * guard can refuse it. Validators are skipped on purpose, so a function can't
 * pass because its input was malformed.
 */

type Handler = (input: { data: unknown }) => Promise<unknown>;
interface RecordedFn {
	(input: { data: unknown }): Promise<unknown>;
	serverMethod: string;
}

const request = vi.hoisted(() => ({ method: "GET" }));
const viewer = vi.hoisted(() => ({ id: "" }));

vi.mock("@tanstack/react-start", () => {
	function builder(method: string) {
		const self = {
			validator: () => self,
			handler: (handler: Handler) =>
				Object.assign((input: { data: unknown }) => handler({ data: input.data }), { serverMethod: method }),
		};
		return self;
	}
	return { createServerFn: (options?: { method?: string }) => builder(options?.method ?? "GET") };
});
vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => new Request("http://localhost/_serverFn/x", { method: request.method }),
	getRequestHeaders: () => new Headers(),
	getCookie: () => undefined,
}));
vi.mock("@/lib/auth/server", () => ({
	auth: {
		api: {
			getSession: async () => ({
				user: { id: viewer.id, email: `${viewer.id}@example.com`, name: viewer.id, role: "user" },
				session: { id: "s" },
			}),
		},
	},
}));
// Every feature on, so no function is refused only because this deployment doesn't offer it.
vi.mock("@workspace/deployment", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@workspace/deployment")>();
	return {
		...actual,
		getDeployment: () => {
			const deployment = actual.getDeployment();
			const features = Object.fromEntries(Object.keys(deployment.features).map((key) => [key, key !== "readOnly"]));
			return { ...deployment, features };
		},
	};
});
vi.mock("@/lib/boss-client", () => ({ getBoss: async () => ({ send: vi.fn(async () => "job") }) }));
const UPSTREAM_ERROR = 500;
// Nothing here may reach a customer's site or a provider.
vi.stubGlobal(
	"fetch",
	vi.fn(async () => new Response("{}", { status: UPSTREAM_ERROR })),
);

const modules = import.meta.glob<Record<string, unknown>>(["../*.ts", "!../*.test.ts"]);

/** Not a brand's data: public token links, the signed-in person's own settings, and platform staff tools. */
const NOT_BRAND_WRITES = new Set([
	"notifications-fn.ts:saveLocalePreferenceFn",
	"notifications-fn.ts:setDigestByTokenFn",
	"notifications-fn.ts:updateNotificationSettingsFn",
	"notifications-fn.ts:sendDigestPreviewFn",
	"sharing-fn.ts:setReportSubscriptionByTokenFn",
	"organizations.ts:createOrganizationFn",
	"team.ts:acceptInvitationFn",
]);

/**
 * The refusals a client may get: read-only access, admin-only settings, or no
 * access to the organization at all. Matches "Votre accès est en lecture
 * seule…", rejects "Cannot read properties of undefined".
 */
const REFUSED =
	/read-only|lecture seule|Client access|accès client|n’avez pas accès|administrat|Only organization admins|Unauthorized|Forbidden|Access denied|No access|not-found|introuvable/i;

const TAG_CHARS = 8;
const POST_FUNCTIONS_AT_LEAST = 150;
/** Every server module is loaded, which takes a while when the suite runs in parallel. */
const LOADING_MS = 60_000;
const tag = randomUUID().slice(0, TAG_CHARS);
const ORG = `org-cw-${tag}`;
const BRAND = `brand-cw-${tag}`;
const CLIENT = `client-cw-${tag}`;

function payload(): Record<string, unknown> {
	const known: Record<string, unknown> = {
		brandId: BRAND,
		organizationId: ORG,
		orgId: ORG,
		memberId: `m-${CLIENT}`,
		id: randomUUID(),
		name: "Client Brand",
		brandName: "Client Brand",
		website: "https://client.example",
	};
	return new Proxy(known, {
		get: (target, key) => (typeof key === "string" && key in target ? target[key] : undefined),
	});
}

async function postFunctions(): Promise<{ name: string; fn: RecordedFn }[]> {
	const loaded = await Promise.all(
		Object.entries(modules).map(async ([path, load]) => ({
			file: path.slice(path.lastIndexOf("/") + 1),
			exports: await load(),
		})),
	);
	return loaded
		.flatMap(({ file, exports }) =>
			Object.entries(exports).map(([exportName, value]) => ({
				name: `${file}:${exportName}`,
				fn: value as RecordedFn,
			})),
		)
		.filter(({ fn }) => typeof fn === "function" && fn.serverMethod === "POST")
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** Some functions report a refusal as a value ({ ok: false, refusal }) so their form can explain it. */
function refusalIn(result: unknown): string | null {
	const refusal = (result as { ok?: unknown; refusal?: unknown } | null)?.refusal;
	return (result as { ok?: unknown } | null)?.ok === false && typeof refusal === "string" ? refusal : null;
}

async function outcomeOf(fn: RecordedFn): Promise<string> {
	return fn({ data: payload() }).then(
		(result: unknown) => refusalIn(result) ?? "accepted",
		(error: unknown) => (error instanceof Error ? error.message : String(error)),
	);
}

beforeAll(async () => {
	await db.insert(organization).values({ id: ORG, name: "Agency", slug: ORG, createdAt: new Date() });
	await db.insert(brands).values({
		id: BRAND,
		organizationId: ORG,
		name: "Client Brand",
		website: "https://client.example",
		onboarded: true,
	});
	await db.insert(user).values({ id: CLIENT, name: CLIENT, email: `${CLIENT}@example.com`, emailVerified: true });
	await db
		.insert(member)
		.values({ id: `m-${CLIENT}`, organizationId: ORG, userId: CLIENT, role: "client", createdAt: new Date() });
	await setMemberBrandScopes(ORG, `m-${CLIENT}`, [BRAND]);
	viewer.id = CLIENT;
});

afterAll(async () => {
	await db.delete(brands).where(inArray(brands.id, [BRAND]));
	await db.delete(organization).where(inArray(organization.id, [ORG]));
	await db.delete(user).where(inArray(user.id, [CLIENT]));
	vi.unstubAllGlobals();
});

describe("a client of the agency", () => {
	it(
		"is refused by every POST server function, even when it sends a GET",
		async () => {
			const functions = await postFunctions();
			expect(functions.length).toBeGreaterThan(POST_FUNCTIONS_AT_LEAST);
			request.method = "GET";
			const outcomes = await Promise.all(
				functions
					.filter(({ name }) => !NOT_BRAND_WRITES.has(name))
					.map(async ({ name, fn }) => ({ name, outcome: await outcomeOf(fn) })),
			);
			const accepted = outcomes
				.filter(({ outcome }) => !REFUSED.test(outcome))
				.map(({ name, outcome }) => `${name} → ${outcome}`);
			expect(accepted).toEqual([]);
		},
		LOADING_MS,
	);
});

describe("a client's refusal", () => {
	it("is told in its own language that the access is read-only", async () => {
		const { requireBrandWrite } = await import("@/lib/auth/helpers");
		const refusal = (locale: "fr" | "en") =>
			runWithLocale(locale, () => requireBrandWrite(BRAND)).then(
				() => "accepted",
				(error: Error) => error.message,
			);
		const french = await refusal("fr");
		expect(french).toContain("lecture seule");
		expect(french).not.toMatch(/Forbidden|read-only/);
		expect(await refusal("en")).toContain("read-only");
	});
});
