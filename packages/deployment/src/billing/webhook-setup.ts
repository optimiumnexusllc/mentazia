/**
 * Creates and repairs the billing webhook endpoint through the Stripe API. Stripe returns an endpoint's
 * signing secret only when it creates it, and the API cannot roll a secret (the Dashboard can), so whenever
 * Mentazia does not hold the secret of the endpoint in place, or the endpoint was made for another API
 * version (which cannot be changed afterwards), the repair creates a new endpoint, stores its secret, then
 * deletes the old one. Deliveries overlap for a moment rather than stop: an event sent to both endpoints is
 * journaled once and e-mails once (both keyed on the event id), and better-auth applies the same subscription
 * state twice, which changes nothing. Deleting the old endpoint cancels Stripe's pending retries to it.
 *
 * Only endpoints of this instance are ever changed or deleted: the one whose secret is stored, those at this
 * instance's exact URL, and those tagged with this instance's origin. Another instance sharing the Stripe
 * account (staging, another domain) is left alone.
 */

import { createHash } from "node:crypto";
import Stripe from "stripe";

export const ENDPOINT_METADATA = { mentazia: "billing" } as const;

/** The metadata of an endpoint this instance creates: the tag, and its origin so other instances leave it alone. */
export function endpointMetadata(url: string): Record<string, string> {
	return { ...ENDPOINT_METADATA, origin: originOf(url) ?? "" };
}

function originOf(url: string): string | null {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
}

/** Events are shaped for the SDK's version, the one @better-auth/stripe and our handlers are typed against. */
export const WEBHOOK_API_VERSION = Stripe.API_VERSION;

export interface EndpointSummary {
	id: string;
	url: string;
	status: string;
	enabledEvents: string[];
	apiVersion: string | null;
	taggedByUs: boolean;
	/** The origin recorded in the tag, null on endpoints tagged before origins were recorded. */
	taggedOrigin: string | null;
	livemode: boolean;
}

export type WebhookIssue =
	| { code: "absent" }
	| { code: "duplicate"; ids: string[] }
	| { code: "missing-events"; events: string[] }
	| { code: "all-events" }
	| { code: "disabled" }
	| { code: "api-version"; actual: string | null; expected: string }
	| { code: "wrong-url"; id: string; url: string }
	| { code: "other-origin"; id: string; url: string }
	| { code: "secret-not-stored" };

export interface WebhookInspection {
	url: string;
	current: EndpointSummary | null;
	matching: EndpointSummary[];
	issues: WebhookIssue[];
	/** No issue that stops or doubles deliveries. */
	healthy: boolean;
}

export type WebhookClient = {
	webhookEndpoints: Pick<Stripe["webhookEndpoints"], "list" | "create" | "update" | "del">;
};

export function summarizeEndpoint(endpoint: Stripe.WebhookEndpoint): EndpointSummary {
	return {
		id: endpoint.id,
		url: endpoint.url,
		status: endpoint.status,
		enabledEvents: [...endpoint.enabled_events],
		apiVersion: endpoint.api_version,
		taggedByUs: endpoint.metadata?.mentazia === ENDPOINT_METADATA.mentazia,
		taggedOrigin: endpoint.metadata?.origin || null,
		livemode: endpoint.livemode,
	};
}

/** Stripe allows 16 event destinations per account, so one page holds them all. */
const ENDPOINTS_PAGE = 100;

export async function listEndpoints(client: WebhookClient): Promise<EndpointSummary[]> {
	const page = await client.webhookEndpoints.list({ limit: ENDPOINTS_PAGE });
	return page.data.map(summarizeEndpoint);
}

function pathOf(url: string): string | null {
	try {
		// Trailing slashes: "/api/auth/stripe/webhook/" becomes "/api/auth/stripe/webhook"; "/a/b" is unchanged.
		// Try it: https://regex101.com/?regex=%5C%2F%2B%24&testString=%2Fapi%2Fauth%2Fstripe%2Fwebhook%2F
		return new URL(url).pathname.replace(/\/+$/, "");
	} catch {
		return null;
	}
}

export interface InspectOptions {
	url: string;
	required: readonly string[];
	storedEndpointId: string | null;
	apiVersion?: string;
}

function endpointIssues(current: EndpointSummary, options: InspectOptions, expected: string): WebhookIssue[] {
	const issues: WebhookIssue[] = [];
	if (current.url !== options.url) issues.push({ code: "wrong-url", id: current.id, url: current.url });
	if (current.status !== "enabled") issues.push({ code: "disabled" });
	const wildcard = current.enabledEvents.includes("*");
	if (wildcard) issues.push({ code: "all-events" });
	const missing = wildcard ? [] : options.required.filter((type) => !current.enabledEvents.includes(type));
	if (missing.length > 0) issues.push({ code: "missing-events", events: missing });
	if (current.apiVersion !== expected) issues.push({ code: "api-version", actual: current.apiVersion, expected });
	if (current.id !== options.storedEndpointId) issues.push({ code: "secret-not-stored" });
	return issues;
}

const BLOCKING: ReadonlySet<WebhookIssue["code"]> = new Set([
	"absent",
	"duplicate",
	"missing-events",
	"disabled",
	"wrong-url",
]);

export function inspectWebhookEndpoints(
	endpoints: readonly EndpointSummary[],
	options: InspectOptions,
): WebhookInspection {
	const expected = options.apiVersion ?? WEBHOOK_API_VERSION;
	const origin = originOf(options.url);
	const matching = endpoints.filter(
		(endpoint) =>
			endpoint.url === options.url ||
			endpoint.id === options.storedEndpointId ||
			(endpoint.taggedByUs && endpoint.taggedOrigin !== null && endpoint.taggedOrigin === origin),
	);
	const current =
		matching.find((endpoint) => endpoint.id === options.storedEndpointId) ??
		matching.find((endpoint) => endpoint.url === options.url) ??
		matching[0] ??
		null;
	const issues: WebhookIssue[] = current ? endpointIssues(current, options, expected) : [{ code: "absent" }];
	if (matching.length > 1) issues.push({ code: "duplicate", ids: matching.map((endpoint) => endpoint.id) });
	const path = pathOf(options.url);
	const elsewhere = endpoints
		.filter((endpoint) => !matching.includes(endpoint) && path !== null && pathOf(endpoint.url) === path)
		.map((endpoint): WebhookIssue => ({ code: "other-origin", id: endpoint.id, url: endpoint.url }));
	issues.push(...elsewhere);
	return { url: options.url, current, matching, issues, healthy: !issues.some((issue) => BLOCKING.has(issue.code)) };
}

export type WebhookAction =
	| { kind: "create"; url: string; events: string[]; apiVersion: string }
	| { kind: "update"; id: string; url: string; events: string[]; enable: boolean }
	| { kind: "delete"; id: string; url: string };

export interface RepairOptions {
	rotate: boolean;
	required: readonly string[];
	apiVersion?: string;
}

function needsUpdate(endpoint: EndpointSummary, url: string, events: readonly string[]): boolean {
	const sameEvents =
		endpoint.enabledEvents.length === events.length && events.every((type) => endpoint.enabledEvents.includes(type));
	return endpoint.url !== url || endpoint.status !== "enabled" || !sameEvents;
}

/**
 * Keeps the endpoint Mentazia holds the secret of when it is on the right API version, fixing its address,
 * events and status; otherwise (or on a rotation) creates a fresh one. Every other endpoint of this instance
 * (see inspectWebhookEndpoints) is deleted, so each event arrives once.
 */
export function planWebhookRepair(
	inspection: WebhookInspection,
	storedEndpointId: string | null,
	options: RepairOptions,
): WebhookAction[] {
	const expected = options.apiVersion ?? WEBHOOK_API_VERSION;
	const events = [...options.required];
	const keep = options.rotate
		? undefined
		: inspection.matching.find((endpoint) => endpoint.id === storedEndpointId && endpoint.apiVersion === expected);
	const create: WebhookAction = { kind: "create", url: inspection.url, events, apiVersion: expected };
	const update = keep && needsUpdate(keep, inspection.url, events);
	const first: WebhookAction[] = keep ? [] : [create];
	if (keep && update) {
		first.push({ kind: "update", id: keep.id, url: inspection.url, events, enable: keep.status !== "enabled" });
	}
	const deletions = inspection.matching
		.filter((endpoint) => endpoint !== keep)
		.map((endpoint): WebhookAction => ({ kind: "delete", id: endpoint.id, url: endpoint.url }));
	return [...first, ...deletions];
}

const KEY_HASH_LENGTH = 24;

/**
 * `attempt` is random per click: a retry of that click reuses the key and creates one endpoint, while a new click
 * (say, after the endpoint was deleted by hand) is a new request that Stripe does not answer from its cache.
 */
export function webhookIdempotencyKey(mode: string, actions: readonly WebhookAction[], attempt: string): string {
	const digest = createHash("sha256").update(JSON.stringify({ mode, actions, attempt })).digest("hex");
	return `mentazia-webhook-${digest.slice(0, KEY_HASH_LENGTH)}`;
}

export interface ApplyWebhookOptions {
	idempotencyKey: string;
	/** Called with the new endpoint's secret before any old endpoint is deleted; it must store it. */
	onCreated: (endpoint: EndpointSummary, secret: string) => Promise<void>;
}

export interface WebhookApplyResult {
	endpoint: EndpointSummary | null;
	created: boolean;
	deleted: string[];
}

function isMissingResource(error: unknown): boolean {
	return error instanceof Stripe.errors.StripeError && error.code === "resource_missing";
}

/** Runs `step` on each item in turn, never two at once, so each Stripe call sees the previous one's effect. */
async function inTurn<T>(items: readonly T[], step: (item: T) => Promise<void>): Promise<void> {
	await items.reduce<Promise<void>>(async (previous, item) => {
		await previous;
		await step(item);
	}, Promise.resolve());
}

async function createEndpoint(
	client: WebhookClient,
	action: Extract<WebhookAction, { kind: "create" }>,
	options: ApplyWebhookOptions,
): Promise<EndpointSummary> {
	const made = await client.webhookEndpoints.create(
		{
			url: action.url,
			enabled_events: action.events as Stripe.WebhookEndpointCreateParams.EnabledEvent[],
			api_version: action.apiVersion as Stripe.WebhookEndpointCreateParams.ApiVersion,
			description: "Mentazia billing (better-auth)",
			metadata: endpointMetadata(action.url),
		},
		{ idempotencyKey: `${options.idempotencyKey}-create` },
	);
	if (!made.secret) throw new Error("Stripe did not return the new endpoint's signing secret");
	const endpoint = summarizeEndpoint(made);
	await options.onCreated(endpoint, made.secret);
	return endpoint;
}

async function updateEndpoint(
	client: WebhookClient,
	action: Extract<WebhookAction, { kind: "update" }>,
	options: ApplyWebhookOptions,
): Promise<EndpointSummary> {
	const updated = await client.webhookEndpoints.update(
		action.id,
		{
			url: action.url,
			enabled_events: action.events as Stripe.WebhookEndpointUpdateParams.EnabledEvent[],
			metadata: endpointMetadata(action.url),
			...(action.enable ? { disabled: false } : {}),
		},
		{ idempotencyKey: `${options.idempotencyKey}-update-${action.id}` },
	);
	return summarizeEndpoint(updated);
}

/** The endpoint is created (and its secret stored) or updated first; old ones are deleted only after. */
export async function applyWebhookPlan(
	client: WebhookClient,
	actions: readonly WebhookAction[],
	options: ApplyWebhookOptions,
): Promise<WebhookApplyResult> {
	let endpoint: EndpointSummary | null = null;
	let created = false;
	await inTurn(actions, async (action) => {
		if (action.kind === "create") {
			endpoint = await createEndpoint(client, action, options);
			created = true;
		} else if (action.kind === "update") {
			endpoint = await updateEndpoint(client, action, options);
		}
	});
	const deletions = actions.filter((action) => action.kind === "delete");
	await inTurn(deletions, async (action) => {
		try {
			await client.webhookEndpoints.del(action.id);
		} catch (error) {
			if (!isMissingResource(error)) throw error;
		}
	});
	return { endpoint, created, deleted: deletions.map((action) => action.id) };
}
