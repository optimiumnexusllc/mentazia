import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BodyTooLarge, readCapped, readCappedRaw } from "./read-capped";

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

describe("readCappedRaw", () => {
	it("keeps the bytes as sent, compressed and with their BOM, and gives the readable text alongside", async () => {
		const json = '{"a":1}';
		const zipped = gzipSync(json);
		const request = new Request("https://app.example/x", {
			method: "POST",
			headers: { "content-encoding": "gzip" },
			body: zipped,
		});
		const read = await readCappedRaw(request, MAX);
		expect(Buffer.from(read.bytes).equals(zipped)).toBe(true);
		expect(read.text).toBe(json);
		const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json)]);
		const withBom = await readCappedRaw(new Request("https://app.example/x", { method: "POST", body: bom }), MAX);
		expect(Buffer.from(withBom.bytes).equals(bom)).toBe(true);
	});

	it("refuses a body, or what it inflates to, past the cap", async () => {
		const { request } = endless();
		await expect(readCappedRaw(request, MAX)).rejects.toThrow(BodyTooLarge);
		const bomb = gzipSync("a".repeat(MAX * CHUNKS));
		const inflating = new Request("https://app.example/x", {
			method: "POST",
			headers: { "content-encoding": "gzip" },
			body: bomb,
		});
		await expect(readCappedRaw(inflating, MAX)).rejects.toThrow(BodyTooLarge);
	});
});
