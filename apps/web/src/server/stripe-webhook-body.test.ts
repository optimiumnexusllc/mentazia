import { describe, expect, it } from "vitest";
import { capStripeWebhookBody, STRIPE_WEBHOOK_MAX_BYTES } from "./stripe-webhook-body";

const WEBHOOK = "https://app.example.com/api/auth/stripe/webhook";
const CHUNK = 16 * 1024;
const PAYLOAD_TOO_LARGE = 413;

function chunked(totalChunks: number): { request: Request; pulled: () => number } {
	let count = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			count += 1;
			if (count > totalChunks) controller.close();
			else controller.enqueue(new Uint8Array(CHUNK).fill("a".charCodeAt(0)));
		},
	});
	const request = new Request(WEBHOOK, { method: "POST", body, duplex: "half" } as RequestInit);
	return { request, pulled: () => count };
}

describe("the Stripe webhook body cap", () => {
	it("refuses a chunked body past the cap without reading it all", async () => {
		const manyChunks = 1000;
		const { request, pulled } = chunked(manyChunks);
		const result = await capStripeWebhookBody(request);
		expect(result).toBeInstanceOf(Response);
		expect((result as Response).status).toBe(PAYLOAD_TOO_LARGE);
		expect(pulled()).toBeLessThan(STRIPE_WEBHOOK_MAX_BYTES / CHUNK + 3);
	});

	it("refuses a declared length past the cap at once", async () => {
		const request = new Request(WEBHOOK, {
			method: "POST",
			headers: { "content-length": String(STRIPE_WEBHOOK_MAX_BYTES + 1) },
			body: "{}",
		});
		expect(((await capStripeWebhookBody(request)) as Response).status).toBe(PAYLOAD_TOO_LARGE);
	});

	it("passes an event's exact bytes and signature header on", async () => {
		const payload = '{"id":"evt_1","object":"event","note":"é ✓"}';
		const request = new Request(WEBHOOK, {
			method: "POST",
			headers: { "stripe-signature": "t=1,v1=abc" },
			body: payload,
		});
		const result = (await capStripeWebhookBody(request)) as Request;
		expect(result).toBeInstanceOf(Request);
		expect(result.headers.get("stripe-signature")).toBe("t=1,v1=abc");
		expect(await result.text()).toBe(payload);
	});

	it("leaves every other auth route alone", async () => {
		const smallChunks = 2;
		const { request } = chunked(smallChunks);
		const other = new Request("https://app.example.com/api/auth/sign-in/email", { method: "POST", body: "{}" });
		expect(await capStripeWebhookBody(other)).toBe(other);
		expect(await capStripeWebhookBody(request)).toBeInstanceOf(Request);
	});
});
