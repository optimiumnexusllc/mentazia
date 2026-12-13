/**
 * For any other stack (Contentful, Sanity, Strapi, a custom back office): a
 * signed POST to an HTTPS address of the customer's, pinned to a public IP.
 * The payload is versioned and documented in docs/features/connecteurs-cms.md;
 * the receiver answers 2xx, optionally with what it did and a receipt we send
 * back to undo. Same delivery id and idempotency key on every retry.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { tl } from "@workspace/i18n";
import { z } from "zod";
import { ApplyError } from "../apply/errors";
import type { ChangeLine } from "../apply/registry";
import { payloadHash, type ValidAsset } from "../apply/validate";
import { markdownToHtml } from "../content/markdown";
import type { ConnectorCapabilities } from "../db/schema-cms";
import { signWebhook } from "../lab/alerts/messages";
import { maskSecret } from "../secret-box";
import { faqHtml, faqSchema } from "./content";
import type { ConnectorDefinition, ConnectorSession } from "./core";
import { BACKOFF_BASE, HTTP, isOk, JSON_INDENT, list, realSleep, record, refusal, request, text } from "./http";

/** Bumped only for a breaking change; receivers should check it. */
export const WEBHOOK_VERSION = "2026-12-01";
export const WEBHOOK_SECRET_PREFIX = "mzwh1_";
const SECRET_BYTES = 32;
const MAX_ATTEMPTS = 3;
const FIRST_RETRY_MS = 1_000;
const MAX_ANSWER_BYTES = 64_000;
const MS_PER_SECOND = 1000;
const MAX_LINES = 20;
const MIN_SECRET_CHARS = 20;

const settingsSchema = z.object({
	url: z
		.string()
		.url()
		.refine((value) => value.startsWith("https://"), "https"),
	publishAllowed: z.boolean().default(false),
});
const credentialsSchema = z.object({ secret: z.string().min(MIN_SECRET_CHARS) });

export type WebhookSettings = z.infer<typeof settingsSchema>;
export type WebhookCredentials = z.infer<typeof credentialsSchema>;
type Session = ConnectorSession<WebhookSettings, WebhookCredentials>;

export function newWebhookSecret(): string {
	return `${WEBHOOK_SECRET_PREFIX}${randomBytes(SECRET_BYTES).toString("base64url")}`;
}

export type WebhookEvent = "ping" | "asset.apply" | "asset.revert";

/** The HTML Mentazia would write itself, so a receiver can store it without a Markdown parser. */
function rendered(asset: ValidAsset): string | null {
	if (asset.kind === "page") return markdownToHtml(asset.payload.markdown);
	if (asset.kind === "faq") return faqHtml(asset.payload.items, asset.payload.heading);
	if (asset.kind === "page-update" && asset.payload.appendMarkdown) return markdownToHtml(asset.payload.appendMarkdown);
	return null;
}

export function webhookBody(
	event: WebhookEvent,
	input: { deliveryId: string; brandId: string; domain: string; now: number },
	extra: Record<string, unknown> = {},
): string {
	return JSON.stringify({
		version: WEBHOOK_VERSION,
		type: event,
		id: input.deliveryId,
		createdAt: new Date(input.now).toISOString(),
		brand: { id: input.brandId, domain: input.domain },
		...extra,
	});
}

function assetPayload(asset: ValidAsset, assetId: string): Record<string, unknown> {
	return {
		id: assetId,
		kind: asset.kind,
		payloadHash: payloadHash(asset.kind, asset.payload),
		payload: asset.payload,
		html: rendered(asset),
		jsonld: asset.kind === "faq" ? faqSchema(asset) : null,
	};
}

interface Delivery {
	readonly status: number;
	readonly answer: Record<string, unknown>;
}

function retriable(status: number): boolean {
	return status === HTTP.tooMany || status >= HTTP.serverError;
}

/**
 * Sends one event, signed like our alert webhooks: x-mentazia-signature is
 * "sha256=" + HMAC-SHA256(secret, `${timestamp}.${body}`). Network errors, 429
 * and 5xx are retried twice (1 s, 2 s) with the same delivery id.
 */
async function deliver(
	session: Session,
	event: WebhookEvent,
	idempotencyKey: string,
	extra: Record<string, unknown>,
	attempt = 0,
	deliveryId = randomUUID(),
): Promise<Delivery> {
	const now = session.now();
	const body = webhookBody(event, { deliveryId, brandId: session.brandId, domain: session.domain, now }, extra);
	const timestamp = Math.floor(now / MS_PER_SECOND);
	const retry = async () => {
		await (session.http.sleep ?? realSleep)(FIRST_RETRY_MS * BACKOFF_BASE ** attempt);
		return deliver(session, event, idempotencyKey, extra, attempt + 1, deliveryId);
	};
	let reply: Awaited<ReturnType<typeof request>>;
	try {
		reply = await request(
			new URL(session.settings.url),
			{
				method: "POST",
				maxBytes: MAX_ANSWER_BYTES,
				headers: {
					"content-type": "application/json",
					accept: "application/json",
					"user-agent": "Mentazia-Webhook/1.0",
					"x-mentazia-event": event,
					"x-mentazia-delivery": deliveryId,
					"x-mentazia-timestamp": String(timestamp),
					"x-mentazia-signature": signWebhook(body, session.credentials.secret, timestamp),
					"idempotency-key": idempotencyKey,
				},
				body,
			},
			session.http,
		);
	} catch (error) {
		if (attempt + 1 < MAX_ATTEMPTS) return retry();
		throw error;
	}
	if (retriable(reply.status) && attempt + 1 < MAX_ATTEMPTS) return retry();
	if (reply.status >= HTTP.redirect && reply.status < HTTP.badRequest)
		throw new ApplyError("connector-refused", { detail: "redirect" });
	if (!isOk(reply)) throw refusal(reply);
	return { status: reply.status, answer: record(reply.json) };
}

function answerLines(answer: Record<string, unknown>): ChangeLine[] {
	return list(answer.changes)
		.slice(0, MAX_LINES)
		.map((line) => ({
			label: text(line.label).slice(0, MAX_ANSWER_BYTES),
			before: typeof line.before === "string" ? line.before : null,
			after: typeof line.after === "string" ? line.after : null,
		}));
}

/**
 * One key per apply, kept in the undo state; its undo's key derives from it, so
 * a retried undo repeats its key while the next apply and undo get new ones.
 */
function revertKey(applyKey: string): string {
	return createHash("sha256").update(`revert:${applyKey}`).digest("hex");
}

/** Only a web address the receiver gives back is shown as a link. */
function webLink(value: unknown): string | null {
	if (typeof value !== "string" || !URL.canParse(value)) return null;
	const protocol = new URL(value).protocol;
	return protocol === "https:" || protocol === "http:" ? value : null;
}

async function testWebhook(session: Session): Promise<ConnectorCapabilities> {
	const delivery = await deliver(session, "ping", randomUUID(), {});
	const url = new URL(session.settings.url);
	return {
		name: url.hostname,
		url: url.origin,
		scopes: [],
		checks: [
			{ key: "domain", ok: true },
			{ key: "reachable", ok: true, detail: `HTTP ${delivery.status}` },
			{
				key: "signature",
				ok: delivery.answer.signature === "valid" || delivery.answer.ok === true,
				detail: text(delivery.answer.signature) || undefined,
			},
		],
	};
}

export const webhookConnector: ConnectorDefinition<WebhookSettings, WebhookCredentials> = {
	platform: "webhook",
	endpointSettings: ["url"],
	settingsSchema,
	credentialsSchema,
	publishable: true,
	hint: (credentials) => maskSecret(credentials.secret),
	test: testWebhook,
	supports: () => true,
	preview: async (_session, asset) => [
		{
			label: tl("Envoyé à votre adresse (aperçu local)", "Sent to your address (local preview)"),
			before: null,
			after: JSON.stringify({ kind: asset.kind, payload: asset.payload }, null, JSON_INDENT),
		},
	],
	apply: async (session, asset, ctx) => {
		const applyKey = randomUUID();
		const { answer } = await deliver(session, "asset.apply", applyKey, {
			mode: ctx.mode,
			asset: assetPayload(asset, ctx.assetId),
		});
		const fallback = ctx.mode === "draft" ? "draft" : "live";
		const status = answer.status === "draft" || answer.status === "live" ? answer.status : fallback;
		const changes = answerLines(answer);
		return {
			status,
			link: webLink(answer.link),
			changes: changes.length ? changes : [{ label: tl("Envoyé", "Sent"), before: null, after: asset.kind }],
			undo: { kind: asset.kind, receipt: record(answer.receipt), applyKey },
		};
	},
	undo: async (session, undo, ctx) => {
		const applyKey = text(undo.applyKey);
		const { answer } = await deliver(session, "asset.revert", applyKey ? revertKey(applyKey) : randomUUID(), {
			asset: { id: ctx.assetId, kind: text(undo.kind) },
			receipt: record(undo.receipt),
		});
		return answerLines(answer);
	},
};
