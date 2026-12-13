/**
 * One alert, four shapes. Slack incoming webhooks take `text` (the notification
 * fallback) and Block Kit `blocks`; Teams Workflows webhooks take a message with
 * an Adaptive Card attachment (version 1.4, which Teams renders everywhere); a
 * generic webhook gets JSON signed with HMAC-SHA256 over "timestamp.body".
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { tl } from "@workspace/i18n";

export type AlertSeverity = "high" | "medium";

export interface AlertItem {
	title: string;
	explanation: string;
	severity: AlertSeverity;
}

export interface AlertMessage {
	brandId: string;
	brandName: string;
	/** What the rule watches, e.g. "Chute de visibilité". */
	ruleLabel: string;
	items: AlertItem[];
	url: string;
	occurredAt: Date;
	test?: boolean;
}

export interface EmailMessage {
	subject: string;
	html: string;
	text: string;
}

/** Slack's section text limit is 3000 characters; a card past Teams' 28 KB is refused. */
const SLACK_SECTION_CHARS = 2900;
export const MAX_ITEMS_PER_MESSAGE = 5;
const ADAPTIVE_CARD_VERSION = "1.4";
export const SIGNATURE_HEADER = "x-mentazia-signature";
export const TIMESTAMP_HEADER = "x-mentazia-timestamp";
const SIGNATURE_PREFIX = "sha256=";
/** Receivers should refuse a signature older than this, so a captured request can't be replayed later. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
const MS_PER_SECOND = 1000;

function headline(message: AlertMessage): string {
	const first = message.items[0]?.title ?? message.ruleLabel;
	const more = message.items.length - 1;
	const prefix = message.test ? tl("[Test] ", "[Test] ") : "";
	return more > 0
		? `${prefix}${message.brandName} · ${first} ${tl(`(+${more} autres)`, `(+${more} more)`)}`
		: `${prefix}${message.brandName} · ${first}`;
}

const shown = (message: AlertMessage) => message.items.slice(0, MAX_ITEMS_PER_MESSAGE);

/** Slack reads &, < and > as control characters in mrkdwn; everything else is literal. */
export function escapeSlack(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const severityLabel = (severity: AlertSeverity) =>
	severity === "high" ? tl("Important", "Important") : tl("À noter", "Worth noting");

export function slackPayload(message: AlertMessage): Record<string, unknown> {
	const sections = shown(message).map((item) => ({
		type: "section",
		text: {
			type: "mrkdwn",
			text: `*${escapeSlack(item.title)}* — ${escapeSlack(severityLabel(item.severity))}\n${escapeSlack(item.explanation)}`.slice(
				0,
				SLACK_SECTION_CHARS,
			),
		},
	}));
	return {
		text: headline(message),
		blocks: [
			{ type: "section", text: { type: "mrkdwn", text: `*${escapeSlack(headline(message))}*` } },
			...sections,
			{
				type: "context",
				elements: [
					{
						type: "mrkdwn",
						text: escapeSlack(
							`Mentazia · ${message.ruleLabel} · ${message.occurredAt.toISOString().slice(0, "YYYY-MM-DD".length)}`,
						),
					},
				],
			},
			{
				type: "actions",
				elements: [
					{
						type: "button",
						text: { type: "plain_text", text: tl("Ouvrir dans Mentazia", "Open in Mentazia") },
						url: message.url,
					},
				],
			},
		],
	};
}

export function teamsPayload(message: AlertMessage): Record<string, unknown> {
	return {
		type: "message",
		attachments: [
			{
				contentType: "application/vnd.microsoft.card.adaptive",
				contentUrl: null,
				content: {
					$schema: "http://adaptivecards.io/schemas/adaptive-card.json",
					type: "AdaptiveCard",
					version: ADAPTIVE_CARD_VERSION,
					body: [
						{ type: "TextBlock", text: headline(message), weight: "Bolder", size: "Medium", wrap: true },
						...shown(message).flatMap((item) => [
							{
								type: "TextBlock",
								text: `${item.title} — ${severityLabel(item.severity)}`,
								weight: "Bolder",
								wrap: true,
								spacing: "Medium",
							},
							{ type: "TextBlock", text: item.explanation, wrap: true, isSubtle: true },
						]),
						{
							type: "FactSet",
							facts: [
								{ title: tl("Marque", "Brand"), value: message.brandName },
								{ title: tl("Règle", "Rule"), value: message.ruleLabel },
								{ title: tl("Date", "Date"), value: message.occurredAt.toISOString() },
							],
						},
					],
					actions: [
						{ type: "Action.OpenUrl", title: tl("Ouvrir dans Mentazia", "Open in Mentazia"), url: message.url },
					],
				},
			},
		],
	};
}

export function webhookPayload(message: AlertMessage): Record<string, unknown> {
	return {
		type: message.test ? "mentazia.alert.test" : "mentazia.alert",
		brand: { id: message.brandId, name: message.brandName },
		rule: message.ruleLabel,
		items: message.items,
		url: message.url,
		occurredAt: message.occurredAt.toISOString(),
	};
}

/** "sha256=<hex>" of HMAC-SHA256(secret, `${timestamp}.${body}`), as Stripe and GitHub do it. */
export function signWebhook(body: string, secret: string, timestamp: number): string {
	return `${SIGNATURE_PREFIX}${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/** What a receiver runs: constant-time comparison, and a timestamp no older than the tolerance. */
export function verifyWebhookSignature(
	body: string,
	secret: string,
	timestamp: number,
	signature: string,
	now = Date.now(),
): boolean {
	if (Math.abs(now / MS_PER_SECOND - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;
	const expected = Buffer.from(signWebhook(body, secret, timestamp));
	const given = Buffer.from(signature);
	return expected.length === given.length && timingSafeEqual(expected, given);
}

export function signedWebhookRequest(
	message: AlertMessage,
	secret: string,
	now = Date.now(),
): { body: string; headers: Record<string, string> } {
	const body = JSON.stringify(webhookPayload(message));
	const timestamp = Math.floor(now / MS_PER_SECOND);
	return {
		body,
		headers: {
			"content-type": "application/json",
			[TIMESTAMP_HEADER]: String(timestamp),
			[SIGNATURE_HEADER]: signWebhook(body, secret, timestamp),
		},
	};
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

export function emailMessage(message: AlertMessage): EmailMessage {
	const items = shown(message);
	const html = `
		<div style="font-family: sans-serif; max-width: 560px; margin: 0 auto;">
			<p style="font-size: 18px; font-weight: 700; color: #4338ca; margin: 0 0 16px;">Mentazia</p>
			<h1 style="font-size: 18px;">${escapeHtml(headline(message))}</h1>
			${items
				.map(
					(item) =>
						`<h2 style="font-size: 15px; margin: 16px 0 4px;">${escapeHtml(item.title)} <span style="color: #6b7280; font-weight: 400;">(${escapeHtml(severityLabel(item.severity))})</span></h2><p style="margin: 0; color: #374151;">${escapeHtml(item.explanation)}</p>`,
				)
				.join("")}
			<p style="margin-top: 20px;"><a href="${escapeHtml(message.url)}" style="display: inline-block; padding: 10px 20px; background-color: #4338ca; color: #ffffff; text-decoration: none; border-radius: 6px;">${escapeHtml(tl("Ouvrir dans Mentazia", "Open in Mentazia"))}</a></p>
			<p style="color: #9ca3af; font-size: 12px;">${escapeHtml(message.ruleLabel)} · Mentazia</p>
		</div>`.trim();
	const text = [
		headline(message),
		"",
		...items.flatMap((item) => [`${item.title} (${severityLabel(item.severity)})`, item.explanation, ""]),
		message.url,
	].join("\n");
	return { subject: headline(message), html, text };
}
