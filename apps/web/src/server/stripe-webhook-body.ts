/**
 * The Stripe webhook (/api/auth/stripe/webhook) is public, and @better-auth/stripe reads its body whole before
 * checking the signature, so the body is capped here first, chunked uploads included. Stripe's events are a few
 * kilobytes; the bytes are passed on untouched, since the signature covers them exactly.
 */

export const STRIPE_WEBHOOK_PATH = "/api/auth/stripe/webhook";
const KIB = 1024;
const MAX_EVENT_KIB = 256;
export const STRIPE_WEBHOOK_MAX_BYTES = MAX_EVENT_KIB * KIB;
const PAYLOAD_TOO_LARGE = 413;

async function readBytes(body: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(size);
	chunks.reduce((offset, chunk) => {
		bytes.set(chunk, offset);
		return offset + chunk.byteLength;
	}, 0);
	return bytes;
}

function tooLarge(): Response {
	return new Response("Payload Too Large", { status: PAYLOAD_TOO_LARGE });
}

/** The request to hand to better-auth, or a 413 for a webhook body over the cap; other paths pass through. */
export async function capStripeWebhookBody(
	request: Request,
	max = STRIPE_WEBHOOK_MAX_BYTES,
): Promise<Request | Response> {
	if (new URL(request.url).pathname.replace(/\/+$/, "") !== STRIPE_WEBHOOK_PATH) return request;
	if (Number(request.headers.get("content-length") ?? 0) > max) return tooLarge();
	if (!request.body) return request;
	const bytes = await readBytes(request.body, max);
	if (!bytes) return tooLarge();
	const headers = new Headers(request.headers);
	headers.delete("content-length");
	headers.delete("transfer-encoding");
	return new Request(request.url, { method: request.method, headers, body: bytes });
}
