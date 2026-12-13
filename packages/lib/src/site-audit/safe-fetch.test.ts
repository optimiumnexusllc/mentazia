import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	assertPublicUrl,
	type HopResponse,
	isPublicAddress,
	pinnedRequest,
	type Resolver,
	safeFetch,
	UnsafeUrlError,
} from "./safe-fetch";

const PUBLIC_V4 = "93.184.216.34";
const publicResolver: Resolver = async () => [{ address: PUBLIC_V4, family: 4 }];
const init = { headers: {}, timeoutMs: 5_000, maxBytes: 1_000_000 };

function hop(status: number, headers: Record<string, string> = {}, body = ""): HopResponse {
	return { status, headers: new Headers(headers), body };
}

describe("isPublicAddress", () => {
	it.each([
		"::ffff:a9fe:a9fe",
		"::ffff:169.254.169.254",
		"::ffff:7f00:1",
		"0:0:0:0:0:ffff:7f00:0001",
		"::ffff:10.0.0.1",
		"::7f00:1",
		"::127.0.0.1",
		"::",
		"::1",
		"64:ff9b::a9fe:a9fe",
		"64:ff9b::127.0.0.1",
		"64:ff9b:1::1",
		"2002:7f00:1::",
		"2002:a9fe:a9fe::1",
		"2002:c0a8:0101::",
		"2001::1",
		"2001:db8::1",
		"3fff::1",
		"fd00::1",
		"fe80::1%eth0",
		"fec0::1",
		"ff02::1",
		"100::1",
		"192.88.99.1",
		"255.255.255.255",
		"224.0.0.1",
		"not-an-ip",
	])("rejects %s", (address) => {
		expect(isPublicAddress(address)).toBe(false);
	});

	it.each([
		"8.8.8.8",
		"2606:4700:4700::1111",
		"::ffff:8.8.8.8",
		"::ffff:808:808",
		"64:ff9b::808:808",
		"2002:808:808::1",
	])("accepts %s", (address) => {
		expect(isPublicAddress(address)).toBe(true);
	});
});

describe("assertPublicUrl", () => {
	it.each([
		"http://[::ffff:169.254.169.254]/latest/meta-data/",
		"http://[::ffff:7f00:1]/",
		"http://[64:ff9b::a9fe:a9fe]/",
		"http://[2002:a9fe:a9fe::]/",
		"http://0x7f.1/",
		"http://2130706433/",
	])("refuses %s", async (url) => {
		await expect(assertPublicUrl(new URL(url), publicResolver)).rejects.toThrow(UnsafeUrlError);
	});

	it("refuses a host whose DNS answer includes a private address", async () => {
		const resolve: Resolver = async () => [
			{ address: PUBLIC_V4, family: 4 },
			{ address: "::ffff:a9fe:a9fe", family: 6 },
		];
		await expect(assertPublicUrl(new URL("https://mixed.example/"), resolve)).rejects.toThrow(UnsafeUrlError);
	});
});

describe("safeFetch", () => {
	it.each(["http://[::ffff:a9fe:a9fe]/", "http://[::ffff:7f00:1]/", "http://127.0.0.1/"])(
		"refuses a redirect to %s without requesting it",
		async (location) => {
			const request = vi.fn(async () => hop(302, { location }));
			await expect(
				safeFetch(new URL("https://site.example/"), {}, { resolve: publicResolver, request }),
			).rejects.toThrow(UnsafeUrlError);
			expect(request).toHaveBeenCalledTimes(1);
		},
	);

	it("refuses a redirect to a host that resolves to a private address", async () => {
		const resolve: Resolver = async (host) =>
			host === "internal.example" ? [{ address: "10.0.0.5", family: 4 }] : [{ address: PUBLIC_V4, family: 4 }];
		const request = vi.fn(async () => hop(301, { location: "https://internal.example/admin" }));
		await expect(safeFetch(new URL("https://site.example/"), {}, { resolve, request })).rejects.toThrow(UnsafeUrlError);
		expect(request).toHaveBeenCalledTimes(1);
	});

	it("follows a redirect to a public host", async () => {
		const request = vi
			.fn<(url: URL) => Promise<HopResponse>>()
			.mockResolvedValueOnce(hop(302, { location: "/home" }))
			.mockResolvedValueOnce(hop(200, { "content-type": "text/html" }, "<h1>Hi</h1>"));
		const page = await safeFetch(new URL("https://site.example/"), {}, { resolve: publicResolver, request });
		expect(page?.url).toBe("https://site.example/home");
		expect(page?.body).toBe("<h1>Hi</h1>");
	});

	it("refuses the connection when DNS answers a private address after the check (rebinding)", async () => {
		const resolve = vi
			.fn<Resolver>()
			.mockResolvedValueOnce([{ address: PUBLIC_V4, family: 4 }])
			.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
		await expect(safeFetch(new URL("http://rebind.example/"), {}, { resolve })).rejects.toThrow(UnsafeUrlError);
		expect(resolve.mock.calls.length).toBeGreaterThanOrEqual(2);
	});
});

describe("pinnedRequest", () => {
	let server: http.Server | undefined;
	afterEach(async () => {
		if (server) {
			server.closeAllConnections();
			await new Promise((done) => server?.close(done));
			server = undefined;
		}
	});

	async function listen(handler: http.RequestListener): Promise<number> {
		server = http.createServer(handler);
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		return (server.address() as AddressInfo).port;
	}

	it("connects to the address it checked, sending the original host name", async () => {
		const port = await listen((req, res) => res.end(`host=${req.headers.host}`));
		const resolve: Resolver = async () => [{ address: "127.0.0.1", family: 4 }];
		const response = await pinnedRequest(new URL(`http://pinned.example:${port}/`), init, {
			resolve,
			isAllowed: (address) => address === "127.0.0.1",
		});
		expect(response.body).toBe(`host=pinned.example:${port}`);
	});

	it("never opens a connection to an address the check refuses", async () => {
		let connections = 0;
		const port = await listen((_req, res) => res.end("secret"));
		server?.on("connection", () => connections++);
		const resolve: Resolver = async () => [{ address: "127.0.0.1", family: 4 }];
		await expect(pinnedRequest(new URL(`http://pinned.example:${port}/`), init, { resolve })).rejects.toThrow(
			UnsafeUrlError,
		);
		await expect(pinnedRequest(new URL(`http://127.0.0.1:${port}/`), init)).rejects.toThrow(UnsafeUrlError);
		expect(connections).toBe(0);
	});

	it("caps an endless or highly compressed body", async () => {
		const bomb = gzipSync(Buffer.alloc(20_000_000, "a"));
		const port = await listen((_req, res) => {
			res.writeHead(200, { "content-encoding": "gzip", "content-type": "text/html" });
			res.end(bomb);
		});
		const response = await pinnedRequest(
			new URL(`http://127.0.0.1:${port}/`),
			{ ...init, maxBytes: 10_000 },
			{ isAllowed: () => true },
		);
		expect(response.body.length).toBe(10_000);
	});
});
