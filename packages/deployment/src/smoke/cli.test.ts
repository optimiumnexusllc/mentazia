import { generateKeyPairSync } from "node:crypto";
import { clearGoogleTokenCache } from "@workspace/lib/search-engines";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allIntegrationChecks } from "../integration-checks";
import { parseArgs, runSmoke } from "./cli";

const DFS_PASSWORD = "dfs-pass-0123456789";
const STRIPE_KEY = "sk_live_51Hsecretsecretsecret";
const RESEND_KEY = "re_resendSecretKey12345";
const CLORO_KEY = "cloro-key-abcdef123456";
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SERVICE_ACCOUNT = JSON.stringify({
	client_email: "smoke@project.iam.gserviceaccount.com",
	private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
});

const ENV: Record<string, string> = {
	DATAFORSEO_LOGIN: "ops@example.com",
	DATAFORSEO_PASSWORD: DFS_PASSWORD,
	CLORO_API_KEY: CLORO_KEY,
	STRIPE_SECRET_KEY: STRIPE_KEY,
	STRIPE_WEBHOOK_SECRET: "whsec_abcdefabcdef",
	RESEND_API_KEY: RESEND_KEY,
	RESEND_FROM_EMAIL: "Mentazia <hello@mail.example.com>",
	GOOGLE_SERVICE_ACCOUNT_JSON: SERVICE_ACCOUNT,
	SCRAPE_TARGETS: "stub:stub",
};

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

function stripePrices(url: URL): Response {
	const keys = url.searchParams
		.getAll("lookup_keys[]")
		.concat(
			[...url.searchParams.entries()].filter(([name]) => /^lookup_keys\[\d+\]$/.test(name)).map(([, value]) => value),
		);
	return Response.json({
		object: "list",
		url: "/v1/prices",
		has_more: false,
		data: keys.map((key, index) => ({
			id: `price_${index}${key.length}`,
			object: "price",
			active: true,
			lookup_key: key,
			currency: "usd",
			unit_amount: 4900,
			recurring: { interval: key.endsWith("annual") ? "year" : "month" },
		})),
	});
}

const healthy: Record<string, Handler> = {
	"https://api.dataforseo.com/v3/appendix/user_data": () =>
		Response.json({
			status_code: 20000,
			status_message: "Ok.",
			tasks: [
				{
					status_code: 20000,
					status_message: "Ok.",
					result: [{ login: "ops@example.com", money: { total: 50, balance: 42.5 } }],
				},
			],
		}),
	"https://api.cloro.dev/v1/credits": () =>
		Response.json({ remaining: 48209.9, perCycle: 1562500, cycleResetsAt: "2026-12-31T00:00:00.000Z" }),
	"https://oauth2.googleapis.com/token": () => Response.json({ access_token: "ya29.token", expires_in: 3600 }),
	"https://www.googleapis.com/webmasters/v3/sites": () =>
		Response.json({ siteEntry: [{ siteUrl: "sc-domain:example.com", permissionLevel: "siteRestrictedUser" }] }),
	"https://analyticsadmin.googleapis.com/v1beta/accountSummaries": () =>
		Response.json({
			accountSummaries: [
				{
					name: "accountSummaries/1",
					account: "accounts/1",
					displayName: "Client",
					propertySummaries: [
						{ property: "properties/123456", displayName: "Site", propertyType: "PROPERTY_TYPE_ORDINARY" },
					],
				},
			],
		}),
	"https://api.stripe.com/v1/prices": stripePrices,
	"https://api.resend.com/domains": () =>
		Response.json({
			object: "list",
			has_more: false,
			data: [
				{
					id: "d91cd9bd-1176-453e-8fc1-35364d380206",
					name: "mail.example.com",
					status: "verified",
					created_at: "2026-04-26 20:21:26.347412+00",
					region: "eu-west-1",
					capabilities: { sending: "enabled", receiving: "disabled" },
				},
			],
		}),
};

function fakeFetch(overrides: Record<string, Handler> = {}): typeof fetch {
	const handlers = { ...healthy, ...overrides };
	return (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
		const key = `${url.origin}${url.pathname}`;
		const handler = handlers[key];
		if (!handler) throw new TypeError(`fetch failed: unexpected ${key}`);
		return handler(url, init);
	}) as typeof fetch;
}

async function smoke(argv: string[], fetcher = fakeFetch()) {
	vi.stubGlobal("fetch", fetcher);
	const out: string[] = [];
	const err: string[] = [];
	const record = vi.fn(async () => undefined);
	const code = await runSmoke(
		argv,
		{ checks: allIntegrationChecks(), fetch: fetcher, record },
		{ out: (text) => out.push(text), err: (text) => err.push(text), color: false },
	);
	return { code, out: out.join("\n"), err: err.join("\n"), record };
}

const SERVICES = ["dataforseo", "cloro", "google-search-console", "google-analytics", "stripe", "resend"];

beforeEach(() => {
	for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
	vi.stubEnv("BING_WEBMASTER_API_KEY", "");
	clearGoogleTokenCache();
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

describe("smoke command", () => {
	it("reports every configured service as OK with a checked format, and exits 0", async () => {
		const { code, out, record } = await smoke(["--provider", SERVICES.join(",")]);
		expect(code).toBe(0);
		expect(out).toMatch(/^OK\s+DataForSEO \(compte\)\s+Solde 42\.50 USD .*format OK/m);
		expect(out).toMatch(/^OK\s+Stripe \(prix du catalogue\)\s+12 prix trouvés \(mode live\)/m);
		expect(out).toMatch(/^OK\s+Resend \(domaine d’envoi\)\s+Domaine mail\.example\.com vérifié/m);
		expect(out).toMatch(/^OK\s+Google Search Console\s+1 propriété/m);
		expect(out).toMatch(/^OK\s+Google Analytics 4\s+1 propriété/m);
		expect(out).toMatch(/6 OK · 0 à surveiller · 0 KO/);
		expect(record).toHaveBeenCalledOnce();
	});

	it("prints a JSON report with durations and shape states", async () => {
		const { code, out } = await smoke(["--json", "-p", "dataforseo,cloro"]);
		expect(code).toBe(0);
		const report = JSON.parse(out);
		expect(report.summary).toEqual({ ok: 2, warn: 0, ko: 0, "not-configured": 0 });
		for (const result of report.results) {
			expect(result).toMatchObject({ status: "ok", shape: "valid" });
			expect(typeof result.durationMs).toBe("number");
		}
	});

	it("fails with exit code 1 and an actionable message, without printing the secret the error echoed", async () => {
		const { code, out } = await smoke(
			["-p", "dataforseo"],
			fakeFetch({
				"https://api.dataforseo.com/v3/appendix/user_data": () =>
					Response.json({ status_code: 40100, status_message: `You are not authorized (password ${DFS_PASSWORD})` }),
			}),
		);
		expect(code).toBe(1);
		expect(out).toMatch(/^KO\s+DataForSEO \(compte\)\s+You are not authorized/m);
		expect(out).not.toContain(DFS_PASSWORD);
		expect(out).toContain("[masqué]");
	});

	it("never prints a key, even one a service echoes back in an error", async () => {
		const { out } = await smoke(
			["-p", "stripe,resend,cloro"],
			fakeFetch({
				"https://api.stripe.com/v1/prices": () =>
					Response.json(
						{ error: { message: `Invalid API Key provided: ${STRIPE_KEY}`, type: "invalid_request_error" } },
						{ status: 401 },
					),
				"https://api.resend.com/domains": () =>
					Response.json(
						{ name: "validation_error", message: `API key ${RESEND_KEY} is invalid`, statusCode: 401 },
						{ status: 401 },
					),
				"https://api.cloro.dev/v1/credits": () => new Response(`bad key Bearer ${CLORO_KEY}`, { status: 401 }),
			}),
		);
		for (const secret of [STRIPE_KEY, RESEND_KEY, CLORO_KEY]) expect(out).not.toContain(secret);
		expect(out.match(/^KO/gm)).toHaveLength(3);
	});

	it("does not print a secret echoed by a failure to keep the history", async () => {
		vi.stubGlobal("fetch", fakeFetch());
		const err: string[] = [];
		await runSmoke(
			["--provider", "dataforseo"],
			{
				checks: allIntegrationChecks(),
				fetch: fakeFetch(),
				record: async () => {
					throw new Error(`connection to postgres://ops:${DFS_PASSWORD}@db/elmo refused`);
				},
			},
			{ out: () => undefined, err: (text) => err.push(text), color: false },
		);
		expect(err.join("\n")).toMatch(/Historique non enregistré/);
		expect(err.join("\n")).not.toContain(DFS_PASSWORD);
	});

	it("flags a changed response format as a failure", async () => {
		const { code, out } = await smoke(
			["-p", "cloro"],
			fakeFetch({ "https://api.cloro.dev/v1/credits": () => Response.json({ remaining: 12, perCycle: "lots" }) }),
		);
		expect(code).toBe(1);
		expect(out).toMatch(/^KO\s+Cloro \(crédits\)\s+Format de réponse inattendu, credits : perCycle/m);
		expect(out).toContain("FORMAT CHANGÉ");
	});

	it("names missing prices and the command that creates them", async () => {
		const { code, out } = await smoke(
			["-p", "stripe"],
			fakeFetch({
				"https://api.stripe.com/v1/prices": (url) => {
					const response = stripePrices(url);
					return response.json().then((body) => Response.json({ ...body, data: body.data.slice(1) }));
				},
			}),
		);
		expect(code).toBe(1);
		expect(out).toMatch(/prix absents : elmo_cloud_\w+.*stripe-setup/);
	});

	it("asks Stripe for at most ten lookup keys per call", async () => {
		const seen: number[] = [];
		await smoke(
			["-p", "stripe"],
			fakeFetch({
				"https://api.stripe.com/v1/prices": (url) => {
					seen.push([...url.searchParams.keys()].filter((name) => name.startsWith("lookup_keys")).length);
					return stripePrices(url);
				},
			}),
		);
		expect(seen.length).toBeGreaterThan(1);
		expect(Math.max(...seen)).toBeLessThanOrEqual(10);
	});

	it("warns rather than fails on a low balance or an unverified sender domain", async () => {
		const { code, out } = await smoke(
			["-p", "dataforseo,resend"],
			fakeFetch({
				"https://api.dataforseo.com/v3/appendix/user_data": () =>
					Response.json({
						status_code: 20000,
						status_message: "Ok.",
						tasks: [
							{
								status_code: 20000,
								status_message: "Ok.",
								result: [{ login: "x", money: { total: 5, balance: 1.2 } }],
							},
						],
					}),
				"https://api.resend.com/domains": () =>
					Response.json({
						object: "list",
						has_more: false,
						data: [{ id: "d", name: "mail.example.com", status: "pending" }],
					}),
			}),
		);
		expect(out).toMatch(/^ATTENTION\s+DataForSEO \(compte\)\s+Solde 1\.20 USD · solde bas/m);
		expect(out).toMatch(/^KO\s+Resend .*n’est pas vérifié \(statut pending\)/m);
		expect(code).toBe(1);
	});

	it("reports unconfigured services without failing", async () => {
		vi.stubEnv("STRIPE_SECRET_KEY", "");
		const { code, out } = await smoke(["-p", "stripe,bing-webmaster"]);
		expect(code).toBe(0);
		expect(out).toMatch(/^NON CONFIGURÉ\s+Stripe \(prix du catalogue\)\s+STRIPE_SECRET_KEY absent/m);
		expect(out).toMatch(/^NON CONFIGURÉ\s+Bing Webmaster Tools/m);
	});

	it("rejects an unknown provider or argument with exit code 2", async () => {
		expect((await smoke(["--provider", "nope"])).code).toBe(2);
		expect((await smoke(["--provider"])).code).toBe(2);
		expect((await smoke(["--frobnicate"])).code).toBe(2);
	});

	it("parses repeated and comma-separated provider names", () => {
		expect(parseArgs(["-p", "stripe", "--provider=resend,cloro", "--free", "--no-record"])).toMatchObject({
			only: ["stripe", "resend", "cloro"],
			freeOnly: true,
			record: false,
		});
	});
});
