import type { AlertChannelKind } from "../../db/schema-lab";
import { assertPublicUrl, type HopRequest, type HopResponse, pinnedRequest } from "../../site-audit/safe-fetch";
import {
	type AlertMessage,
	type EmailMessage,
	emailMessage,
	signedWebhookRequest,
	slackPayload,
	teamsPayload,
} from "./messages";

export class AlertChannelError extends Error {
	constructor(public readonly code: "email" | "slack-url" | "teams-url" | "webhook-url" | "secret") {
		super(code);
	}
}

export interface DeliveryDeps {
	/** One POST, redirects not followed. Defaults to a connection pinned to a checked public address. */
	send?: (url: URL, init: HopRequest) => Promise<HopResponse>;
	checkUrl?: (url: URL) => Promise<void>;
	sendEmail?: (to: string, content: EmailMessage) => Promise<void>;
	now?: () => number;
}

export interface OpenChannel {
	kind: AlertChannelKind;
	/** Addresses (comma-separated) or the webhook URL, unsealed. */
	target: string;
	secret: string | null;
}

const TIMEOUT_MS = 10_000;
const MAX_EMAILS = 10;
/** One plain address: matches "ops@acme.example", rejects "Ops <ops@acme.example>". */
const EMAIL_PATTERN = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
/** Commas, semicolons or spaces: splits "a@x.io; b@y.io" in two, leaves "a@x.io" whole. */
const LIST_SEPARATORS = /[,;\s]+/;
const SLACK_HOSTS = ["hooks.slack.com", "hooks.slack-gov.com"];
/** Teams Workflows URLs are served by Power Automate on Azure Logic Apps hosts. */
const TEAMS_HOST_SUFFIXES = [".logic.azure.com", ".powerplatform.com", ".powerautomate.com"];
const ERROR_BODY_CHARS = 200;
const MAX_ANSWER_BYTES = 4_096;
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 300;

function httpsUrl(raw: string, code: AlertChannelError["code"]): URL {
	try {
		const url = new URL(raw.trim());
		if (url.protocol !== "https:" || url.username || url.password) throw new AlertChannelError(code);
		return url;
	} catch {
		throw new AlertChannelError(code);
	}
}

export function parseEmails(raw: string): string[] {
	const emails = [
		...new Set(
			raw
				.split(LIST_SEPARATORS)
				.map((part) => part.trim().toLowerCase())
				.filter(Boolean),
		),
	];
	if (emails.length === 0 || emails.length > MAX_EMAILS || !emails.every((email) => EMAIL_PATTERN.test(email))) {
		throw new AlertChannelError("email");
	}
	return emails;
}

const VALIDATORS: Record<AlertChannelKind, (raw: string) => string> = {
	email: (raw) => parseEmails(raw).join(", "),
	slack: (raw) => {
		const url = httpsUrl(raw, "slack-url");
		if (!SLACK_HOSTS.includes(url.hostname) || !url.pathname.startsWith("/services/")) {
			throw new AlertChannelError("slack-url");
		}
		return url.toString();
	},
	teams: (raw) => {
		const url = httpsUrl(raw, "teams-url");
		if (!TEAMS_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))) throw new AlertChannelError("teams-url");
		return url.toString();
	},
	webhook: (raw) => httpsUrl(raw, "webhook-url").toString(),
};

/** The target as stored, or AlertChannelError when it isn't one this kind of channel accepts. */
export function validateChannelTarget(kind: AlertChannelKind, raw: string): string {
	return VALIDATORS[kind](raw);
}

/**
 * The address is checked first, for a clear error, and checked again when the
 * connection opens, so a name that resolves elsewhere in between is still
 * refused. A webhook that redirects is refused rather than followed to a host
 * nobody checked.
 */
async function post(url: string, body: string, headers: Record<string, string>, deps: DeliveryDeps): Promise<void> {
	const target = new URL(url);
	await (deps.checkUrl ?? assertPublicUrl)(target);
	const response = await (deps.send ?? pinnedRequest)(target, {
		method: "POST",
		headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
		body,
		timeoutMs: TIMEOUT_MS,
		maxBytes: MAX_ANSWER_BYTES,
	});
	if (response.status < HTTP_OK_MIN || response.status >= HTTP_OK_MAX) {
		const detail = response.body.slice(0, ERROR_BODY_CHARS);
		throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
	}
}

const JSON_HEADERS = { "content-type": "application/json" };

export async function deliverAlert(
	channel: OpenChannel,
	message: AlertMessage,
	deps: DeliveryDeps = {},
): Promise<void> {
	const senders: Record<AlertChannelKind, () => Promise<void>> = {
		email: async () => {
			if (!deps.sendEmail) throw new Error("E-mail sending is not configured");
			const content = emailMessage(message);
			const send = deps.sendEmail;
			await Promise.all(parseEmails(channel.target).map((to) => send(to, content)));
		},
		slack: () => post(channel.target, JSON.stringify(slackPayload(message)), JSON_HEADERS, deps),
		teams: () => post(channel.target, JSON.stringify(teamsPayload(message)), JSON_HEADERS, deps),
		webhook: () => {
			if (!channel.secret) throw new AlertChannelError("secret");
			const { body, headers } = signedWebhookRequest(message, channel.secret, (deps.now ?? Date.now)());
			return post(channel.target, body, headers, deps);
		},
	};
	await senders[channel.kind]();
}
