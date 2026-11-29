/**
 * Streams access-log files through the AI traffic aggregator in the browser.
 * Nothing is uploaded: logs hold visitors' IP addresses, so they stay on the
 * user's machine. Gzipped logs (access.log.2.gz) are decompressed on the fly.
 */
import { AiTrafficAggregator, type AiTrafficReport } from "@workspace/lib/ai-traffic";

export async function analyzeLogFiles(files: File[], onProgress: (fraction: number) => void): Promise<AiTrafficReport> {
	const aggregator = new AiTrafficAggregator();
	const total = files.reduce((sum, file) => sum + file.size, 0) || 1;
	let done = 0;
	for (const file of files) {
		const gzipped = /\.gz$/i.test(file.name);
		// Progress follows the compressed bytes read, which is what the file size counts.
		let read = 0;
		const counted = file.stream().pipeThrough(
			new TransformStream<Uint8Array, Uint8Array>({
				transform(chunk, controller) {
					read += chunk.byteLength;
					onProgress(Math.min(1, (done + read) / total));
					controller.enqueue(chunk);
				},
			}),
		);
		// The DOM stream typings disagree on byte-array generics; the runtime types line up.
		const bytes = (
			gzipped ? counted.pipeThrough(new DecompressionStream("gzip") as unknown as TransformStream) : counted
		) as ReadableStream<BufferSource>;
		const reader = bytes.pipeThrough(new TextDecoderStream()).getReader();
		let rest = "";
		for (;;) {
			const { value, done: finished } = await reader.read();
			if (finished) break;
			const text = rest + value;
			const lines = text.split("\n");
			rest = lines.pop() ?? "";
			for (const line of lines) aggregator.add(line);
		}
		if (rest) aggregator.add(rest);
		done += file.size;
	}
	onProgress(1);
	return aggregator.report();
}
