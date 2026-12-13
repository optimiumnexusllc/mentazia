export class BodyTooLarge extends Error {}

/** The body as text, gunzipped if sent so, refused past `max` bytes without reading the rest. */
export async function readCapped(request: Request, max: number): Promise<string> {
	const declared = Number(request.headers.get("content-length") ?? 0);
	if (declared > max) throw new BodyTooLarge();
	if (!request.body) return "";
	const gzipped = (request.headers.get("content-encoding") ?? "").toLowerCase().includes("gzip");
	const stream = gzipped ? request.body.pipeThrough(new DecompressionStream("gzip")) : request.body;
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel();
			throw new BodyTooLarge();
		}
		text += decoder.decode(value, { stream: true });
	}
	return text + decoder.decode();
}
