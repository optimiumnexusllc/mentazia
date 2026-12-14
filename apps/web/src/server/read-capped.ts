export class BodyTooLarge extends Error {}

/** Reads a stream whole, stopping (and cancelling it) as soon as it passes `max` bytes. */
async function drain(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
	const reader = stream.getReader();
	const next = async (chunks: Uint8Array[], size: number): Promise<Uint8Array> => {
		const { done, value } = await reader.read();
		if (done) return Buffer.concat(chunks, size);
		if (size + value.byteLength > max) {
			await reader.cancel();
			throw new BodyTooLarge();
		}
		return next([...chunks, value], size + value.byteLength);
	};
	return next([], 0);
}

function gzipped(request: Request): boolean {
	return (request.headers.get("content-encoding") ?? "").toLowerCase().includes("gzip");
}

function gunzip(bytes: Uint8Array, max: number): Promise<Uint8Array> {
	return drain(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip")), max);
}

/** The body as text, gunzipped if sent so, refused past `max` bytes without reading the rest. */
export async function readCapped(request: Request, max: number): Promise<string> {
	const declared = Number(request.headers.get("content-length") ?? 0);
	if (declared > max) throw new BodyTooLarge();
	if (!request.body) return "";
	const stream = gzipped(request) ? request.body.pipeThrough(new DecompressionStream("gzip")) : request.body;
	return new TextDecoder().decode(await drain(stream, max));
}

/**
 * The bytes exactly as sent (still compressed, BOM kept), for a signature or a
 * digest computed over them, and the same body as text for reading it. Both
 * the bytes and their gunzipped form are refused past `max`.
 */
export async function readCappedRaw(request: Request, max: number): Promise<{ bytes: Uint8Array; text: string }> {
	const declared = Number(request.headers.get("content-length") ?? 0);
	if (declared > max) throw new BodyTooLarge();
	if (!request.body) return { bytes: new Uint8Array(0), text: "" };
	const bytes = await drain(request.body, max);
	const plain = gzipped(request) ? await gunzip(bytes, max) : bytes;
	return { bytes, text: new TextDecoder().decode(plain) };
}
