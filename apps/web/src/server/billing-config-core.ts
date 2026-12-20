/**
 * Paiements › Configuration (/admin/billing): reads the Stripe connection, the webhook and the price catalog,
 * and runs the two actions that change them (create or repair the webhook, synchronize prices). Every action
 * checks the administrator, a rate limit and, in live mode, the typed confirmation, a fresh session and the
 * password; every attempt past the rate limit is written to the audit log. No secret is ever returned.
 */

import {
	applyWebhookPlan,
	billingWebhookUrl,
	type CatalogClient,
	type ConnectionClient,
	countSubscribers,
	type DiffRow,
	executeCatalogSync,
	GUARD_MESSAGES,
	type GuardRefusal,
	guardBillingAction,
	inspectWebhookEndpoints,
	listEndpoints,
	type PasswordCheck,
	type PortalState,
	planFingerprint,
	planWebhookRepair,
	RESTRICTED_KEY_PERMISSIONS,
	readCatalogState,
	readStripeConnection,
	requiredWebhookEvents,
	type StripeConnectionView,
	type StripeKeyInfo,
	type SyncAction,
	type WebhookAction,
	type WebhookClient,
	type WebhookInspection,
	webhookIdempotencyKey,
} from "@workspace/deployment/billing/admin";
import type { CatalogPriceRecord } from "@workspace/lib/billing/catalog-prices";
import {
	appendBillingAudit,
	type BillingAuditEntry,
	readStoredWebhook,
	recentBillingAudit,
	redactSecrets,
	type StoredWebhookView,
	type StripeMode,
	saveStoredWebhook,
} from "@workspace/lib/billing/config-store";
import { type Limit, takeSlot } from "./public-limits";

export type BillingStripeClient = WebhookClient & CatalogClient & ConnectionClient;

export interface BillingActor {
	userId: string;
	email: string;
	isAdmin: boolean;
	/** An administrator acting as another user must not change payment settings in their name. */
	impersonated: boolean;
	sessionCreatedAt: Date;
	checkPassword: (password: string | undefined) => Promise<PasswordCheck>;
}

/** Recent Stripe events as the payment log (Paiements › Suivi) recorded them. */
export interface BillingEventView {
	id: string;
	type: string;
	receivedAt: string;
	status: string | null;
	source: string;
}

export type BillingEventsReader = (limit: number) => Promise<BillingEventView[]>;

export interface BillingDeps {
	key: () => StripeKeyInfo | null;
	client: () => BillingStripeClient;
	appUrl: () => string | undefined;
	envWebhookSecret: () => boolean;
	now: () => Date;
	lastEvents: BillingEventsReader | null;
	lastWebhookAt: (() => Promise<Date | null>) | null;
	/** Stores catalog prices by id before a sync moves any lookup key (billing_catalog_prices). */
	recordPrices: (records: CatalogPriceRecord[]) => Promise<void>;
}

export class BillingAccessError extends Error {}

function requireAdmin(actor: BillingActor): void {
	if (!actor.isAdmin) throw new BillingAccessError("Unauthorized: Admin access required");
}

function requireKey(deps: BillingDeps): StripeKeyInfo {
	const key = deps.key();
	if (!key) throw new Error("STRIPE_SECRET_KEY absent ou invalide");
	return key;
}

function errorText(error: unknown): string {
	return redactSecrets(error instanceof Error ? error.message : String(error));
}

const MINUTE_MS = 60_000;
const ACTION_WINDOW_MINUTES = 10;
const ACTIONS_PER_WINDOW = 6;

export function actionLimit(userId: string): Limit {
	return { key: `billing-config:${userId}`, max: ACTIONS_PER_WINDOW, windowMs: ACTION_WINDOW_MINUTES * MINUTE_MS };
}

/** The price preview reads every catalog price and up to 1,000 subscriptions per replaced price from Stripe. */
const PREVIEWS_PER_WINDOW = 20;

export function previewLimit(userId: string): Limit {
	return { key: `billing-preview:${userId}`, max: PREVIEWS_PER_WINDOW, windowMs: ACTION_WINDOW_MINUTES * MINUTE_MS };
}

export class BillingRateLimitError extends Error {
	constructor() {
		super("Trop de lectures de Stripe en peu de temps : réessayez dans quelques minutes.");
	}
}

export type ActionRefusal = GuardRefusal | "rate-limited" | "impersonated" | "plan-changed" | "not-configured";

export type ActionResult<T> =
	| { ok: true; value: T }
	| { ok: false; refusal: ActionRefusal; message: { fr: string; en: string } };

const OTHER_MESSAGES: Record<Exclude<ActionRefusal, GuardRefusal>, { fr: string; en: string }> = {
	"rate-limited": {
		fr: "Trop d’actions en peu de temps : réessayez dans quelques minutes.",
		en: "Too many actions in a short time: try again in a few minutes.",
	},
	impersonated: {
		fr: "Impossible en se faisant passer pour un autre utilisateur.",
		en: "Not possible while impersonating another user.",
	},
	"plan-changed": {
		fr: "La situation dans Stripe a changé depuis l’aperçu : vérifiez le nouvel aperçu avant d’exécuter.",
		en: "Stripe changed since the preview: check the new preview before running it.",
	},
	"not-configured": {
		fr: "APP_URL doit être une adresse HTTPS publique pour recevoir les webhooks.",
		en: "APP_URL must be a public HTTPS address to receive webhooks.",
	},
};

function refused<T>(refusal: ActionRefusal): ActionResult<T> {
	const message =
		refusal in OTHER_MESSAGES
			? OTHER_MESSAGES[refusal as keyof typeof OTHER_MESSAGES]
			: GUARD_MESSAGES[refusal as GuardRefusal];
	return { ok: false, refusal, message };
}

export interface ActionInput {
	confirmation?: string;
	password?: string;
	/**
	 * Random per click, from the browser: part of every Stripe idempotency key, so a retry of the click creates
	 * nothing twice and a later click is never answered from Stripe's cache of an earlier one.
	 */
	attempt: string;
}

/** Rate limit, then the live-mode proofs; a refusal past the rate limit is audited. */
async function authorizeAction(
	actor: BillingActor,
	deps: BillingDeps,
	mode: StripeMode,
	action: string,
	input: ActionInput,
): Promise<ActionRefusal | null> {
	requireAdmin(actor);
	if (!(await takeSlot(actionLimit(actor.userId), deps.now()))) return "rate-limited";
	const decision = actor.impersonated
		? ({ ok: false, refusal: "impersonated" } as const)
		: guardBillingAction({
				isAdmin: actor.isAdmin,
				mode,
				confirmation: input.confirmation,
				sessionCreatedAt: actor.sessionCreatedAt,
				now: deps.now(),
				password: mode === "live" ? await actor.checkPassword(input.password) : "ok",
			});
	if (decision.ok) return null;
	await appendBillingAudit({
		actorId: actor.userId,
		actorEmail: actor.email,
		action,
		mode,
		outcome: "denied",
		summary: `Refusé : ${decision.refusal}`,
	});
	return decision.refusal;
}

export async function connectionStatus(actor: BillingActor, deps: BillingDeps) {
	requireAdmin(actor);
	const key = deps.key();
	const permissions = RESTRICTED_KEY_PERMISSIONS.map((permission) => ({ ...permission }));
	if (!key) return { configured: false as const, permissions };
	const connection: StripeConnectionView = await readStripeConnection(deps.client(), key);
	return { configured: true as const, connection, permissions };
}

export interface WebhookStatus {
	mode: StripeMode;
	url: string | null;
	urlProblem: "missing" | "invalid" | "not-https" | null;
	requiredEvents: { type: string; why: { fr: string; en: string } }[];
	inspection: WebhookInspection | null;
	listError: string | null;
	stored: StoredWebhookView | null;
	envSecret: boolean;
	/** STRIPE_WEBHOOK_SECRET is set but no longer accepted, since a secret is stored: it should be removed. */
	envSecretIgnored: boolean;
	/** Which secret the webhook verifies with first. */
	secretSource: "stored" | "env" | "none";
	repairPlan: WebhookAction[];
	recentEvents: BillingEventView[] | null;
	/** When the payment log last recorded an event that came through the webhook. */
	lastWebhookAt: Date | null;
}

const RECENT_EVENTS = 5;

function secretSource(stored: StoredWebhookView | null, envSecret: boolean): WebhookStatus["secretSource"] {
	if (stored?.hasSecret) return "stored";
	return envSecret ? "env" : "none";
}

async function inspectFor(deps: BillingDeps, url: string, stored: StoredWebhookView | null, required: string[]) {
	try {
		const endpoints = await listEndpoints(deps.client());
		return {
			inspection: inspectWebhookEndpoints(endpoints, { url, required, storedEndpointId: stored?.endpointId ?? null }),
			listError: null,
		};
	} catch (error) {
		return { inspection: null, listError: errorText(error) };
	}
}

export async function webhookStatus(actor: BillingActor, deps: BillingDeps): Promise<WebhookStatus> {
	requireAdmin(actor);
	const key = requireKey(deps);
	const target = billingWebhookUrl(deps.appUrl());
	const required = requiredWebhookEvents();
	const stored = await readStoredWebhook(key.mode, deps.now());
	const envSecret = deps.envWebhookSecret();
	const { inspection, listError } = target.ok
		? await inspectFor(
				deps,
				target.url,
				stored,
				required.map((event) => event.type),
			)
		: { inspection: null, listError: null };
	const repairPlan = inspection
		? planWebhookRepair(inspection, stored?.hasSecret ? stored.endpointId : null, {
				rotate: false,
				required: required.map((event) => event.type),
			})
		: [];
	const recentEvents = deps.lastEvents ? await deps.lastEvents(RECENT_EVENTS).catch(() => null) : null;
	const lastWebhookAt = deps.lastWebhookAt ? await deps.lastWebhookAt().catch(() => null) : null;
	return {
		mode: key.mode,
		url: target.ok ? target.url : null,
		urlProblem: target.ok ? null : target.reason,
		requiredEvents: required,
		inspection,
		listError,
		stored,
		envSecret,
		envSecretIgnored: envSecret && stored !== null && !stored.envSecretAccepted,
		secretSource: secretSource(stored, envSecret),
		repairPlan,
		recentEvents,
		lastWebhookAt,
	};
}

export interface RepairOutcome {
	actions: WebhookAction[];
	endpointId: string | null;
	created: boolean;
	deleted: string[];
}

export async function repairWebhook(
	actor: BillingActor,
	deps: BillingDeps,
	input: ActionInput & { rotate: boolean },
): Promise<ActionResult<RepairOutcome>> {
	requireAdmin(actor);
	const key = requireKey(deps);
	const action = input.rotate ? "webhook.rotate" : "webhook.repair";
	const refusal = await authorizeAction(actor, deps, key.mode, action, input);
	if (refusal) return refused(refusal);
	const target = billingWebhookUrl(deps.appUrl());
	if (!target.ok) return refused("not-configured");

	const client = deps.client();
	const required = requiredWebhookEvents().map((event) => event.type);
	const stored = await readStoredWebhook(key.mode, deps.now());
	const storedId = stored?.hasSecret ? stored.endpointId : null;
	const audit = { actorId: actor.userId, actorEmail: actor.email, action, mode: key.mode };
	try {
		const endpoints = await listEndpoints(client);
		const accountId = await client.accounts.retrieve(null).then(
			(account) => account.id,
			() => null,
		);
		const inspection = inspectWebhookEndpoints(endpoints, { url: target.url, required, storedEndpointId: storedId });
		const actions = planWebhookRepair(inspection, storedId, { rotate: input.rotate, required });
		const before = inspection.matching.map(({ id, url, status, enabledEvents, apiVersion }) => ({
			id,
			url,
			status,
			enabledEvents,
			apiVersion,
		}));
		const result = await applyWebhookPlan(client, actions, {
			idempotencyKey: webhookIdempotencyKey(key.mode, actions, input.attempt),
			onCreated: (endpoint, secret) =>
				saveStoredWebhook(
					{
						mode: key.mode,
						accountId,
						endpointId: endpoint.id,
						url: endpoint.url,
						enabledEvents: endpoint.enabledEvents,
						secret,
						updatedBy: actor.email,
					},
					deps.now(),
				),
		});
		if (!result.created && result.endpoint && stored) {
			await saveStoredWebhook(
				{
					mode: key.mode,
					accountId: stored.accountId,
					endpointId: result.endpoint.id,
					url: result.endpoint.url,
					enabledEvents: result.endpoint.enabledEvents,
					updatedBy: actor.email,
				},
				deps.now(),
			);
		}
		const endpointId = result.endpoint?.id ?? storedId;
		await appendBillingAudit({
			...audit,
			outcome: "ok",
			summary:
				actions.length === 0
					? "Webhook déjà conforme, rien à changer"
					: `Webhook ${result.created ? "créé" : "mis à jour"} (${endpointId}), ${result.deleted.length} ancien(s) supprimé(s)`,
			before,
			after: { endpointId, url: target.url, events: required, deleted: result.deleted },
		});
		return { ok: true, value: { actions, endpointId, created: result.created, deleted: result.deleted } };
	} catch (error) {
		await appendBillingAudit({ ...audit, outcome: "error", summary: `Échec : ${errorText(error)}` });
		throw new Error(errorText(error));
	}
}

export interface PricePreview {
	mode: StripeMode;
	rows: DiffRow[];
	portal: PortalState;
	actions: SyncAction[];
	/** Live subscriptions left on each price that loses its lookup key, by price id. */
	subscribers: Record<string, { count: number; capped: boolean }>;
	fingerprint: string;
}

async function subscriberCounts(client: CatalogClient, actions: readonly SyncAction[]) {
	const replaced = actions.flatMap((action) =>
		action.kind === "create-price" && action.replaces ? [action.replaces] : [],
	);
	const counts = await Promise.all(replaced.map(async (id) => [id, await countSubscribers(client, id)] as const));
	return Object.fromEntries(counts);
}

export async function previewPriceSync(actor: BillingActor, deps: BillingDeps): Promise<PricePreview> {
	requireAdmin(actor);
	const key = requireKey(deps);
	if (!(await takeSlot(previewLimit(actor.userId), deps.now()))) throw new BillingRateLimitError();
	const client = deps.client();
	const state = await readCatalogState(client);
	return {
		mode: key.mode,
		rows: state.rows,
		portal: state.portal,
		actions: state.actions,
		subscribers: await subscriberCounts(client, state.actions),
		fingerprint: planFingerprint(key.mode, state.actions),
	};
}

export interface SyncOutcome {
	done: { kind: SyncAction["kind"]; lookupKey: string | null; id: string }[];
	/** `kind` is null when the catalog prices could not be recorded, before any step. */
	failed: { kind: SyncAction["kind"] | null; message: string } | null;
}

function lookupKeyOf(action: SyncAction): string | null {
	return "lookupKey" in action ? action.lookupKey : null;
}

export async function runPriceSync(
	actor: BillingActor,
	deps: BillingDeps,
	input: ActionInput & { fingerprint: string },
): Promise<ActionResult<SyncOutcome>> {
	requireAdmin(actor);
	const key = requireKey(deps);
	const refusal = await authorizeAction(actor, deps, key.mode, "prices.sync", input);
	if (refusal) return refused(refusal);
	const client = deps.client();
	const audit = { actorId: actor.userId, actorEmail: actor.email, action: "prices.sync", mode: key.mode };
	const state = await readCatalogState(client).catch(async (error: unknown) => {
		await appendBillingAudit({
			...audit,
			outcome: "error",
			summary: `Lecture de Stripe impossible : ${errorText(error)}`,
		});
		throw new Error(errorText(error));
	});
	if (planFingerprint(key.mode, state.actions) !== input.fingerprint) return refused("plan-changed");

	const result = await executeCatalogSync(client, {
		mode: key.mode,
		state,
		attempt: input.attempt,
		record: deps.recordPrices,
	});
	const outcome: SyncOutcome = {
		done: result.done.map((step) => ({ kind: step.action.kind, lookupKey: lookupKeyOf(step.action), id: step.id })),
		failed: result.failed
			? { kind: result.failed.action?.kind ?? null, message: errorText(result.failed.message) }
			: null,
	};
	await appendBillingAudit({
		...audit,
		outcome: result.failed ? "error" : "ok",
		summary: result.failed
			? `${result.done.length} étape(s) faite(s), échec : ${outcome.failed?.message}`
			: `${result.done.length} étape(s) faite(s) sur ${state.actions.length}`,
		before: state.rows.map((row) => ({
			lookupKey: row.desired.lookupKey,
			priceId: row.existing?.id ?? null,
			status: row.status,
		})),
		after: outcome.done,
	});
	return { ok: true, value: outcome };
}

export async function billingAuditLog(actor: BillingActor): Promise<BillingAuditEntry[]> {
	requireAdmin(actor);
	return recentBillingAudit();
}
