import { describe, expect, it } from "vitest";
import { trackerScript } from "../ai-tracker-script";

type Sent = { url: string; body: { site: string; events: Array<Record<string, unknown>> } };

function run(options: { referrer?: string; search?: string; dnt?: boolean; stored?: string; queued?: unknown[][] }) {
	const sent: Sent[] = [];
	const storage = new Map<string, string>(options.stored ? [["mentazia_ai", options.stored]] : []);
	const script = {
		src: "https://app.mentazia.com/t.js",
		getAttribute: (name: string) => (name === "data-site" ? "mzs_abc" : null),
	};
	const window = {
		navigator: {
			doNotTrack: options.dnt ? "1" : null,
			sendBeacon: (url: string, blob: Blob) => {
				sent.push({ url, body: { site: "", events: [] }, blob } as Sent & { blob: Blob });
				return true;
			},
		},
		sessionStorage: {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => storage.set(k, v),
		},
		crypto: { randomUUID: () => "uuid-1" },
		mentazia: options.queued ? { q: options.queued } : undefined,
	} as Record<string, unknown>;
	const document = { currentScript: script, referrer: options.referrer ?? "" };
	const location = { pathname: "/offre", search: options.search ?? "" };
	new Function("window", "document", "location", "crypto", trackerScript())(window, document, location, window.crypto);
	return { sent, window, storage };
}

async function bodies(sent: Sent[]) {
	return Promise.all(
		sent.map(async (s) => JSON.parse(await ((s as Sent & { blob: Blob }).blob as Blob).text()) as Sent["body"]),
	);
}

describe("the /t.js script", () => {
	it("stays under 3 KB", () => {
		expect(Buffer.byteLength(trackerScript())).toBeLessThan(3_072);
	});

	it("reports a visit from an AI assistant once, with the referrer's origin only", async () => {
		const { sent, storage } = run({ referrer: "https://chatgpt.com/c/123?secret=1" });
		const [body] = await bodies(sent);
		expect(sent[0]?.url).toBe("https://app.mentazia.com/api/collect/v1/events");
		expect(body?.site).toBe("mzs_abc");
		expect(body?.events[0]).toMatchObject({
			type: "visit",
			referrer: "https://chatgpt.com",
			url: "/offre",
			visitId: "uuid-1",
		});
		expect(storage.get("mentazia_ai")).toContain("uuid-1");
		expect(run({ referrer: "https://chatgpt.com/", stored: '{"v":"old"}' }).sent).toHaveLength(0);
	});

	it("recognizes utm_source, ignores other visitors, and respects Do Not Track", () => {
		expect(run({ search: "?utm_source=perplexity" }).sent).toHaveLength(1);
		expect(run({ referrer: "https://www.google.com/" }).sent).toHaveLength(0);
		expect(run({ referrer: "https://chatgpt.com/", dnt: true }).sent).toHaveLength(0);
	});

	it("sends conversions, queued or later, only for visitors who came from an AI", async () => {
		const { sent, window } = run({
			stored: '{"v":"visit-9"}',
			queued: [["conversion", { name: "purchase", value: "49.9", currency: "EUR", id: "order-1" }]],
		});
		(window.mentazia as (cmd: string, p: unknown) => void)("conversion", { name: "signup" });
		const events = (await bodies(sent)).map((b) => b.events[0]);
		expect(events[0]).toEqual({
			type: "conversion",
			id: "c:visit-9:order-1",
			visitId: "visit-9",
			name: "purchase",
			value: 49.9,
			currency: "EUR",
		});
		expect(events[1]).toMatchObject({ name: "signup", value: 0 });
		const stranger = run({ queued: [["conversion", { name: "purchase" }]] });
		expect(stranger.sent).toHaveLength(0);
	});
});
