import crypto from "node:crypto";
import * as p from "@clack/prompts";
import { BRAND } from "@workspace/config/brand";

export function printBanner(): void {
	const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(BRAND.color.slice(i, i + 2), 16));
	console.log(`\n\x1b[1;38;2;${r};${g};${b}m${BRAND.name}\x1b[0m\n`);
}

export const log = {
	info: (msg: string) => p.log.info(msg),
	warn: (msg: string) => p.log.warn(msg),
	error: (msg: string) => p.log.error(msg),
	success: (msg: string) => p.log.success(msg),
	step: (msg: string) => p.log.step(msg),
};

export function assertNotCancelled<T>(value: T | typeof p.CANCEL_SYMBOL): asserts value is T {
	if (p.isCancel(value)) {
		p.cancel("Setup cancelled.");
		process.exit(0);
	}
}

export function generateSecret(bytes = 32, encoding: BufferEncoding = "base64url"): string {
	return crypto.randomBytes(bytes).toString(encoding);
}

export function link(text: string, url: string): string {
	// OSC 8 hyperlink; terminals without support show plain text.
	return `\x1b]8;;${url}\x07${text}\x1b]8;;\x07`;
}

export function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export function indentBlock(block: string, spaces: number): string {
	const indent = " ".repeat(spaces);
	return block
		.split("\n")
		.map((line) => `${indent}${line}`)
		.join("\n");
}
