import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { TRACKED_EVENT_TYPES } from "@workspace/lib/billing/extract";
import { describe, expect, it, vi } from "vitest";
import { FakeStripe } from "./fake-stripe.testkit";
import { billingWebhookUrl, requiredWebhookEventTypes } from "./webhook-events";
import {
	applyWebhookPlan,
	type EndpointSummary,
	inspectWebhookEndpoints,
	listEndpoints,
	planWebhookRepair,
	WEBHOOK_API_VERSION,
	type WebhookClient,
	webhookIdempotencyKey,
} from "./webhook-setup";

const URL_OK = "https://app.example.com/api/auth/stripe/webhook";
const REQUIRED = requiredWebhookEventTypes();

function endpoint(overrides: Partial<EndpointSummary> = {}): EndpointSummary {
	return {
		id: "we_1",
		url: URL_OK,
		status: "enabled",
		enabledEvents: [...REQUIRED],
		apiVersion: WEBHOOK_API_VERSION,
		taggedByUs: true,
		taggedOrigin: "https://app.example.com",
		livemode: false,
		...overrides,
	};
}

function codes(endpoints: EndpointSummary[], storedEndpointId: string | null = "we_1") {
	return inspectWebhookEndpoints(endpoints, { url: URL_OK, required: REQUIRED, storedEndpointId }).issues.map(
		(issue) => issue.code,
	);
}

describe("required events", () => {
	it("cover every type @better-auth/stripe handles in its webhook, and every type the payment log tracks", () => {
		const require = createRequire(import.meta.url);
		const source = readFileSync(require.resolve("@better-auth/stripe"), "utf8");
		const handler = source.slice(source.indexOf("const stripeWebhook"), source.indexOf("// src/schema.ts"));
		// Each `case "type":` of the handler's switch: matches `case "checkout.session.completed":`, not `case foo:`.
		// Try it: https://regex101.com/?regex=case%20%22(%5B%5E%22%5D%2B)%22%3A&testString=case%20%22checkout.session.completed%22%3A
		const handled = [...handler.matchAll(/case "([^"]+)":/g)].map((match) => match[1]);
		expect(handled.length).toBeGreaterThan(0);
		expect(REQUIRED).toEqual(expect.arrayContaining(handled));
		expect(REQUIRED).toEqual(expect.arrayContaining([...TRACKED_EVENT_TYPES]));
		expect(new Set(REQUIRED).size).toBe(REQUIRED.length);
	});
});

describe("webhook address", () => {
	it("is the auth route on the public HTTPS origin", () => {
		expect(billingWebhookUrl("https://app.example.com/")).toEqual({ ok: true, url: URL_OK });
		expect(billingWebhookUrl("http://app.example.com")).toEqual({ ok: false, reason: "not-https" });
		expect(billingWebhookUrl("https://localhost:3000")).toEqual({ ok: false, reason: "not-https" });
		expect(billingWebhookUrl(undefined)).toEqual({ ok: false, reason: "missing" });
	});
});

describe("inspection", () => {
	it("passes a single endpoint with our secret, events and version", () => {
		expect(codes([endpoint()])).toEqual([]);
	});

	it("reports what stops or doubles deliveries", () => {
		expect(codes([])).toEqual(["absent"]);
		expect(codes([endpoint(), endpoint({ id: "we_2", taggedByUs: false })])).toContain("duplicate");
		expect(codes([endpoint({ enabledEvents: REQUIRED.slice(1) })])).toContain("missing-events");
		expect(codes([endpoint({ status: "disabled" })])).toContain("disabled");
		expect(codes([endpoint({ url: "https://old.example.com/api/auth/stripe/webhook" })])).toContain("wrong-url");
		const inspection = inspectWebhookEndpoints([endpoint({ enabledEvents: REQUIRED.slice(1) })], {
			url: URL_OK,
			required: REQUIRED,
			storedEndpointId: "we_1",
		});
		expect(inspection.healthy).toBe(false);
		expect(inspection.issues).toContainEqual({ code: "missing-events", events: [REQUIRED[0]] });
	});

	it("notes what works but deserves attention", () => {
		expect(codes([endpoint({ enabledEvents: ["*"] })])).toEqual(["all-events"]);
		expect(codes([endpoint({ apiVersion: null })])).toEqual(["api-version"]);
		expect(codes([endpoint()], null)).toEqual(["secret-not-stored"]);
		expect(
			codes([
				endpoint(),
				endpoint({ id: "we_9", url: "https://staging.example.com/api/auth/stripe/webhook", taggedByUs: false }),
			]),
		).toEqual(["other-origin"]);
	});
});

describe("repair plan", () => {
	function plan(endpoints: EndpointSummary[], storedId: string | null, rotate = false) {
		const inspection = inspectWebhookEndpoints(endpoints, {
			url: URL_OK,
			required: REQUIRED,
			storedEndpointId: storedId,
		});
		return planWebhookRepair(inspection, storedId, { rotate, required: REQUIRED });
	}

	it("does nothing when all is right", () => {
		expect(plan([endpoint()], "we_1")).toEqual([]);
	});

	it("fixes the events of the endpoint whose secret we hold and removes duplicates", () => {
		const actions = plan(
			[endpoint({ enabledEvents: ["checkout.session.completed"] }), endpoint({ id: "we_2", taggedByUs: false })],
			"we_1",
		);
		expect(actions).toEqual([
			{ kind: "update", id: "we_1", url: URL_OK, events: REQUIRED, enable: false },
			{ kind: "delete", id: "we_2", url: URL_OK },
		]);
	});

	it("recreates an endpoint made by hand, since its secret cannot be read back", () => {
		const actions = plan([endpoint({ id: "we_manual", taggedByUs: false })], null);
		expect(actions.map((action) => action.kind)).toEqual(["create", "delete"]);
	});

	it("recreates an endpoint on another API version, which Stripe cannot change", () => {
		expect(plan([endpoint({ apiVersion: "2024-06-20" })], "we_1").map((action) => action.kind)).toEqual([
			"create",
			"delete",
		]);
	});

	it("rotates on demand", () => {
		expect(plan([endpoint()], "we_1", true).map((action) => action.kind)).toEqual(["create", "delete"]);
	});

	it("never deletes the endpoint of another instance sharing the Stripe account", () => {
		const staging = endpoint({
			id: "we_staging",
			url: "https://staging.example.com/api/auth/stripe/webhook",
			taggedOrigin: "https://staging.example.com",
		});
		const legacy = endpoint({ id: "we_legacy", url: "https://other.example.com/hooks", taggedOrigin: null });
		expect(plan([endpoint(), staging, legacy], "we_1")).toEqual([]);
		expect(plan([endpoint(), staging, legacy], "we_1", true)).not.toContainEqual(
			expect.objectContaining({ kind: "delete", id: "we_staging" }),
		);
		expect(codes([endpoint(), staging])).toEqual(["other-origin"]);
	});

	it("still repairs this instance's endpoint after its domain changed", () => {
		const moved = endpoint({
			url: "https://old.example.com/api/auth/stripe/webhook",
			taggedOrigin: "https://old.example.com",
		});
		expect(plan([moved], "we_1")).toEqual([
			{ kind: "update", id: "we_1", url: URL_OK, events: REQUIRED, enable: false },
		]);
	});
});

describe("applying the plan", () => {
	it("stores the new secret before deleting the old endpoint, then deletes it", async () => {
		const fake = new FakeStripe();
		fake.endpoints.push({
			id: "we_old",
			url: URL_OK,
			status: "enabled",
			enabled_events: ["*"],
			api_version: null,
			metadata: {},
			livemode: false,
		});
		const client = fake.asStripe<WebhookClient>();
		const inspection = inspectWebhookEndpoints(await listEndpoints(client), {
			url: URL_OK,
			required: REQUIRED,
			storedEndpointId: null,
		});
		const actions = planWebhookRepair(inspection, null, { rotate: false, required: REQUIRED });
		const order: string[] = [];
		const onCreated = vi.fn(async (_endpoint: EndpointSummary, secret: string) => {
			order.push(`stored ${secret}`);
			expect(fake.endpoints.map((candidate) => candidate.id)).toContain("we_old");
		});
		const result = await applyWebhookPlan(client, actions, {
			idempotencyKey: webhookIdempotencyKey("test", actions, "attempt-1"),
			onCreated,
		});
		expect(onCreated).toHaveBeenCalledOnce();
		expect(order[0]?.startsWith("stored whsec_")).toBe(true);
		expect(result.created).toBe(true);
		expect(result.deleted).toEqual(["we_old"]);
		expect(fake.endpoints).toHaveLength(1);
		const created = fake.callsTo("webhookEndpoints.create")[0];
		expect(created?.params).toMatchObject({ url: URL_OK, enabled_events: REQUIRED, api_version: WEBHOOK_API_VERSION });
		expect(created?.idempotencyKey).toContain("mentazia-webhook-");
		expect(created?.params).toMatchObject({ metadata: { mentazia: "billing", origin: "https://app.example.com" } });
	});

	it("creates the endpoint again on a new click after it was deleted, while a retry of one click creates one", async () => {
		const fake = new FakeStripe();
		const client = fake.asStripe<WebhookClient>();
		let stored: string | null = null;
		const actionsNow = async () =>
			planWebhookRepair(
				inspectWebhookEndpoints(await listEndpoints(client), {
					url: URL_OK,
					required: REQUIRED,
					storedEndpointId: stored,
				}),
				stored,
				{ rotate: false, required: REQUIRED },
			);
		const apply = (actions: Awaited<ReturnType<typeof actionsNow>>, attempt: string) =>
			applyWebhookPlan(client, actions, {
				idempotencyKey: webhookIdempotencyKey("test", actions, attempt),
				onCreated: async (endpoint) => {
					stored = endpoint.id;
				},
			});
		const first = await actionsNow();
		await apply(first, "click-1");
		await apply(first, "click-1");
		expect(fake.endpoints).toHaveLength(1);
		fake.endpoints = [];
		const again = await apply(await actionsNow(), "click-2");
		expect(again.created).toBe(true);
		expect(fake.endpoints).toHaveLength(1);
	});

	it("deletes nothing when the new secret could not be stored", async () => {
		const fake = new FakeStripe();
		fake.endpoints.push({
			id: "we_old",
			url: URL_OK,
			status: "enabled",
			enabled_events: REQUIRED,
			api_version: null,
			metadata: {},
			livemode: false,
		});
		const client = fake.asStripe<WebhookClient>();
		const actions = planWebhookRepair(
			inspectWebhookEndpoints(await listEndpoints(client), { url: URL_OK, required: REQUIRED, storedEndpointId: null }),
			null,
			{ rotate: false, required: REQUIRED },
		);
		await expect(
			applyWebhookPlan(client, actions, {
				idempotencyKey: "k",
				onCreated: async () => {
					throw new Error("database down");
				},
			}),
		).rejects.toThrow("database down");
		expect(fake.callsTo("webhookEndpoints.del")).toEqual([]);
	});

	it("gives the same idempotency key to a retry of the same click only", () => {
		const actions = [{ kind: "create" as const, url: URL_OK, events: REQUIRED, apiVersion: WEBHOOK_API_VERSION }];
		expect(webhookIdempotencyKey("live", actions, "a")).toBe(webhookIdempotencyKey("live", actions, "a"));
		expect(webhookIdempotencyKey("live", actions, "a")).not.toBe(webhookIdempotencyKey("live", actions, "b"));
		expect(webhookIdempotencyKey("live", actions, "a")).not.toBe(webhookIdempotencyKey("test", actions, "a"));
	});
});
