#!/usr/bin/env node
// Gzip in front of a local build, like Caddy's `encode` in production, so Lighthouse
// measures transfer sizes close to what visitors get.
// Usage: node scripts/seo/compress-proxy.mjs --listen 3102 --target http://localhost:3101
import { createServer, request } from "node:http";
import { createGzip } from "node:zlib";

function arg(name, fallback) {
	const index = process.argv.indexOf(`--${name}`);
	return index > -1 ? process.argv[index + 1] : fallback;
}

const listen = Number(arg("listen", "3102"));
const target = new URL(arg("target", "http://localhost:3101"));
const COMPRESSIBLE = /text\/|javascript|json|xml|svg/;

createServer((incoming, outgoing) => {
	const upstream = request(
		{
			host: target.hostname,
			port: target.port,
			path: incoming.url,
			method: incoming.method,
			headers: { ...incoming.headers, host: target.host, "accept-encoding": "identity" },
		},
		(response) => {
			const type = String(response.headers["content-type"] ?? "");
			const accepts = /\bgzip\b/.test(String(incoming.headers["accept-encoding"] ?? ""));
			if (!accepts || !COMPRESSIBLE.test(type) || response.statusCode === 304) {
				outgoing.writeHead(response.statusCode ?? 502, response.headers);
				response.pipe(outgoing);
				return;
			}
			const headers = { ...response.headers, "content-encoding": "gzip", vary: "Accept-Encoding" };
			delete headers["content-length"];
			outgoing.writeHead(response.statusCode ?? 502, headers);
			response.pipe(createGzip()).pipe(outgoing);
		},
	);
	upstream.on("error", () => {
		outgoing.writeHead(502);
		outgoing.end();
	});
	incoming.pipe(upstream);
}).listen(listen, () => console.log(`gzip proxy on http://localhost:${listen} -> ${target.origin}`));
