import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { type HopRequest, type HopResponse, UnsafeUrlError } from "../../site-audit/safe-fetch";
import { AlertChannelError, deliverAlert, validateChannelTarget } from "./deliver";
import {
	type AlertMessage,
	emailMessage,
	escapeSlack,
	SIGNATURE_HEADER,
	signedWebhookRequest,
	signWebhook,
	slackPayload,
	TIMESTAMP_HEADER,
	teamsPayload,
	verifyWebhookSignature,
} from "./messages";

const message: AlertMessage = {
	brandId: "b1",
	brandName: "Acme <Corp> & Co",
	ruleLabel: "Anomalie",
	items: [
		{ title: "Chute inhabituelle sur chatgpt", explanation: "20 % contre 60 %.", severity: "high" },
		{ title: "Nouvelle source citée : forum.example", explanation: "3 fois cette semaine.", severity: "medium" },
	],
	url: "https://app.mentazia.com/app/org/o/brand/acme",
	occurredAt: new Date("2026-12-10T08:00:00Z"),
};

describe("Slack message", () => {
	it("has the fallback text and escaped Block Kit sections", () => {
		const payload = slackPayload(message) as {
			text: string;
			blocks: Array<{ type: string; text?: { text: string } }>;
		};
		expect(payload.text).toContain("Acme <Corp> & Co");
		expect(payload.blocks[0]?.text?.text).toContain("Acme &lt;Corp&gt; &amp; Co");
		const sections = payload.blocks.filter((b) => b.type === "section");
		expect(sections).toHaveLength(3);
		expect(payload.blocks.at(-1)).toMatchObject({
			type: "actions",
			elements: [{ type: "button", url: message.url }],
		});
		expect(escapeSlack("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
	});
});

describe("Teams message", () => {
	it("wraps an Adaptive Card 1.4 in a message attachment", () => {
		const payload = teamsPayload(message) as {
			type: string;
			attachments: { contentType: string; content: { actions: unknown[] } }[];
		};
		expect(payload.type).toBe("message");
		const attachment = payload.attachments[0] as (typeof payload.attachments)[number];
		expect(attachment.contentType).toBe("application/vnd.microsoft.card.adaptive");
		expect(attachment.content).toMatchObject({ type: "AdaptiveCard", version: "1.4" });
		expect(attachment.content.actions[0]).toMatchObject({ type: "Action.OpenUrl", url: message.url });
		expect(JSON.stringify(payload).length).toBeLessThan(28_000);
	});
});

describe("generic webhook", () => {
	it("signs timestamp.body with HMAC-SHA256", () => {
		const body = '{"a":1}';
		const expected = createHmac("sha256", "s3cret").update(`1700000000.${body}`).digest("hex");
		expect(signWebhook(body, "s3cret", 1_700_000_000)).toBe(`sha256=${expected}`);
	});

	it("sends headers a receiver can verify, and refuses a tampered or stale request", () => {
		const now = Date.parse("2026-12-10T08:00:00Z");
		const { body, headers } = signedWebhookRequest(message, "s3cret", now);
		const timestamp = Number(headers[TIMESTAMP_HEADER]);
		const signature = headers[SIGNATURE_HEADER] as string;
		expect(JSON.parse(body)).toMatchObject({ type: "mentazia.alert", brand: { id: "b1" } });
		expect(verifyWebhookSignature(body, "s3cret", timestamp, signature, now)).toBe(true);
		expect(verifyWebhookSignature(`${body} `, "s3cret", timestamp, signature, now)).toBe(false);
		expect(verifyWebhookSignature(body, "other", timestamp, signature, now)).toBe(false);
		expect(verifyWebhookSignature(body, "s3cret", timestamp, signature, now + 3_600_000)).toBe(false);
	});
});

describe("e-mail", () => {
	it("escapes what the brand and findings contain", () => {
		const email = emailMessage(message);
		expect(email.html).toContain("Acme &lt;Corp&gt; &amp; Co");
		expect(email.html).not.toContain("<Corp>");
		expect(email.text).toContain(message.url);
	});
});

describe("channel targets", () => {
	it("accepts only Slack incoming-webhook URLs for Slack", () => {
		expect(validateChannelTarget("slack", "https://hooks.slack.com/services/T0/B0/X")).toBe(
			"https://hooks.slack.com/services/T0/B0/X",
		);
		expect(() => validateChannelTarget("slack", "https://evil.example/services/x")).toThrow(AlertChannelError);
		expect(() => validateChannelTarget("slack", "http://hooks.slack.com/services/x")).toThrow(AlertChannelError);
	});

	it("accepts Power Automate hosts for Teams", () => {
		expect(() =>
			validateChannelTarget("teams", "https://prod-01.westeurope.logic.azure.com:443/workflows/abc/triggers/manual"),
		).not.toThrow();
		expect(() => validateChannelTarget("teams", "https://example.com/hook")).toThrow(AlertChannelError);
	});

	it("cleans a list of addresses", () => {
		expect(validateChannelTarget("email", "Ops@Acme.example; boss@acme.example")).toBe(
			"ops@acme.example, boss@acme.example",
		);
		expect(() => validateChannelTarget("email", "not an address")).toThrow(AlertChannelError);
	});
});

describe("delivery", () => {
	const answer = (status: number, body: string): HopResponse => ({ status, body, headers: new Headers() });

	it("posts the signed JSON to a webhook", async () => {
		const send = vi.fn(async (_url: URL, _init: HopRequest) => answer(200, "ok"));
		await deliverAlert({ kind: "webhook", target: "https://hooks.acme.example/in", secret: "s3cret" }, message, {
			send,
			checkUrl: async () => undefined,
			now: () => 1_700_000_000_000,
		});
		const [url, init] = send.mock.calls[0] as [URL, HopRequest];
		expect(String(url)).toBe("https://hooks.acme.example/in");
		expect(init.method).toBe("POST");
		expect(
			verifyWebhookSignature(
				String(init.body),
				"s3cret",
				1_700_000_000,
				init.headers[SIGNATURE_HEADER] as string,
				1_700_000_000_000,
			),
		).toBe(true);
	});

	it("checks the address again on the connection itself, whatever the first check said", async () => {
		await expect(
			deliverAlert({ kind: "webhook", target: "https://127.0.0.1:9/in", secret: "s3cret" }, message, {
				checkUrl: async () => undefined,
			}),
		).rejects.toBeInstanceOf(UnsafeUrlError);
	});

	it("fails on a non-2xx answer, and on a redirect, so the log records it", async () => {
		const channel = { kind: "slack" as const, target: "https://hooks.slack.com/services/x", secret: null };
		const deps = (status: number, body: string) => ({
			send: async () => answer(status, body),
			checkUrl: async () => undefined,
		});
		await expect(deliverAlert(channel, message, deps(400, "invalid_payload"))).rejects.toThrow(/400: invalid_payload/);
		await expect(deliverAlert(channel, message, deps(302, ""))).rejects.toThrow(/HTTP 302/);
	});

	it("sends one e-mail per address", async () => {
		const sendEmail = vi.fn(async () => undefined);
		await deliverAlert({ kind: "email", target: "a@x.example, b@x.example", secret: null }, message, { sendEmail });
		expect(sendEmail).toHaveBeenCalledTimes(2);
	});
});
