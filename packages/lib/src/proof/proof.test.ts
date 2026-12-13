import { afterEach, describe, expect, it, vi } from "vitest";
import { type IntegrationCheck, runCheck, runChecks, selectChecks } from "./checks";
import { libChecks, providerChecks } from "./integrations";
import { redact, secretValues } from "./redact";
import { buildReport, exitCode } from "./report";

afterEach(() => vi.unstubAllEnvs());

describe("redact", () => {
	it("masks this server's secrets and common key shapes, and keeps the message on one bounded line", () => {
		const text = redact(
			"token sk_live_ABCDEF123456 failed\nBearer abc.def.ghijkl, url ?apikey=zzz999&x=1 and mine: hunter2hunter2",
			["hunter2hunter2"],
		);
		expect(text).not.toMatch(/sk_live_ABCDEF|abc\.def|zzz999|hunter2/);
		expect(text).toContain("apikey=[masqué]");
		expect(text).not.toContain("\n");
		expect(redact("x".repeat(1000), []).length).toBeLessThanOrEqual(300);
	});

	it("collects the values of secret-looking variables, not of ordinary ones", () => {
		const values = secretValues({ STRIPE_SECRET_KEY: "sk_test_123456789", APP_URL: "https://app.example.com" });
		expect(values).toContain("sk_test_123456789");
		expect(values).not.toContain("https://app.example.com");
	});
});

const check = (overrides: Partial<IntegrationCheck>): IntegrationCheck => ({
	id: "demo",
	label: "Demo",
	group: "network",
	cost: "free",
	missing: () => null,
	run: async () => ({ detail: "fine" }),
	...overrides,
});

describe("integration checks", () => {
	it("turns a slow probe into a failure rather than hanging the run", async () => {
		const slow = check({ run: () => new Promise(() => undefined) });
		const result = await runCheck(slow, { timeoutMs: 20, secrets: [] });
		expect(result).toMatchObject({ status: "ko", message: expect.stringContaining("délai dépassé") });
	});

	it("selects by id, by family prefix or by provider name, and drops paid probes for the daily run", () => {
		const checks = [
			check({ id: "provider:openai-api", cost: "paid" }),
			check({ id: "provider:cloro", cost: "paid" }),
			check({ id: "cloro" }),
			check({ id: "stripe" }),
		];
		const ids = (options: Parameters<typeof selectChecks>[1]) => selectChecks(checks, options).map((c) => c.id);
		expect(ids({ only: ["provider"] })).toEqual(["provider:openai-api", "provider:cloro"]);
		expect(ids({ only: ["cloro"] })).toEqual(["provider:cloro", "cloro"]);
		expect(ids({ freeOnly: true })).toEqual(["cloro", "stripe"]);
	});

	it("keeps results in order and fails the exit code only on a configured failure", async () => {
		const results = await runChecks([
			check({ id: "a", missing: () => "absent" }),
			check({ id: "b", run: async () => ({ detail: "ok", warning: "low" }) }),
			check({ id: "c" }),
		]);
		expect(results.map((r) => r.status)).toEqual(["not-configured", "warn", "ok"]);
		const report = buildReport(results, new Date(), new Date());
		expect(exitCode(report)).toBe(0);
		const failed = await runChecks([check({ run: async () => Promise.reject(new Error("boom")) })]);
		expect(exitCode(buildReport(failed, new Date(), new Date()))).toBe(1);
	});

	it("warns about one bot directory without keys instead of failing every directory", async () => {
		const signatures = libChecks().find((c) => c.id === "bots:signatures") as IntegrationCheck;
		const key = { kty: "OKP", crv: "Ed25519", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" };
		let first = true;
		const fetcher = (async () => {
			const keys = first ? [] : [key];
			first = false;
			return Response.json({ keys });
		}) as unknown as typeof fetch;
		const result = await runCheck(signatures, { fetch: fetcher, secrets: [] });
		expect(result.status).toBe("warn");
		expect(result.shape).toBe("valid");
		expect(result.message).toMatch(/aucune clé Ed25519 utilisable/);
	});

	it("asks each tracked provider one question through the app's own extraction", async () => {
		const checks = providerChecks([
			{ model: "stub", provider: "stub", webSearch: false },
			{ model: "chatgpt", provider: "openai-api", version: "gpt-5-mini", webSearch: true },
			{ model: "claude", provider: "openai-api", version: "other", webSearch: true },
		]);
		expect(checks.map((c) => c.id)).toEqual(["provider:openai-api"]);
		vi.stubEnv("OPENAI_API_KEY", "");
		expect((await runCheck(checks[0] as IntegrationCheck, { secrets: [] })).status).toBe("not-configured");
	});
});
