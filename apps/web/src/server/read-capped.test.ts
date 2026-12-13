import { describe, expect, it } from "vitest";
import { BodyTooLarge, readCapped } from "./read-capped";

const CHUNK = 1_000;
const CHUNKS = 1_000;
const MAX = 5_000;

function endless(): { request: Request; pulled: () => number } {
	let count = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			count += 1;
			if (count > CHUNKS) controller.close();
			else controller.enqueue(new Uint8Array(CHUNK).fill("a".charCodeAt(0)));
		},
	});
	const request = new Request("https://app.example/x", { method: "POST", body, duplex: "half" } as RequestInit);
	return { request, pulled: () => count };
}

describe("readCapped", () => {
	it("stops reading a body without a declared length as soon as it passes the cap", async () => {
		const { request, pulled } = endless();
		await expect(readCapped(request, MAX)).rejects.toThrow(BodyTooLarge);
		expect(pulled()).toBeLessThan(MAX / CHUNK + 3);
	});

	it("reads a small body whole", async () => {
		const request = new Request("https://app.example/x", { method: "POST", body: '{"a":1}' });
		expect(await readCapped(request, MAX)).toBe('{"a":1}');
	});
});
