import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MAX_ATTEMPTS, nextRetryDelay, RETRY_DELAYS_MS, signedRequest } from "./deliver";
import { isoWeek, promptChangeEvents, visibilityDropEvent } from "./detect";
import { shouldReceive, type WebhookEnvelope } from "./events";

const NOW = new Date("2026-12-13T12:00:00Z");

describe("signedRequest", () => {
	it("signs the exact body as t=<seconds>,v1=<HMAC-SHA256 of t.body>, like the robots webhook", () => {
		const envelope: WebhookEnvelope = {
			id: "evt",
			type: "prompt.won",
			createdAt: NOW.toISOString(),
			organizationId: "org",
			brand: { id: "b", name: "Brand" },
			data: { prompt: "q" },
		};
		const { body, headers } = signedRequest(envelope, "whsec_test", "dlv", NOW);
		expect(JSON.parse(body)).toEqual(envelope);
		const t = Math.floor(NOW.getTime() / 1000);
		const expected = createHmac("sha256", "whsec_test").update(`${t}.${body}`).digest("hex");
		expect(headers["x-mentazia-signature"]).toBe(`t=${t},v1=${expected}`);
		expect(headers["x-mentazia-event"]).toBe("prompt.won");
		expect(headers["x-mentazia-delivery"]).toBe("dlv");
	});

	it("gives a different signature for another secret or a changed body", () => {
		const envelope: WebhookEnvelope = {
			id: "evt",
			type: "ping",
			createdAt: NOW.toISOString(),
			organizationId: "org",
			brand: null,
			data: {},
		};
		const a = signedRequest(envelope, "whsec_a", "d", NOW).headers["x-mentazia-signature"];
		const b = signedRequest(envelope, "whsec_b", "d", NOW).headers["x-mentazia-signature"];
		const c = signedRequest({ ...envelope, data: { x: 1 } }, "whsec_a", "d", NOW).headers["x-mentazia-signature"];
		expect(new Set([a, b, c]).size).toBe(3);
	});
});

describe("nextRetryDelay", () => {
	it("waits longer after each failure and stops after the last attempt", () => {
		const delays = Array.from({ length: MAX_ATTEMPTS }, (_, i) => nextRetryDelay(i + 1));
		expect(delays.slice(0, -1)).toEqual(RETRY_DELAYS_MS);
		expect(delays.at(-1)).toBeNull();
		expect([...RETRY_DELAYS_MS].sort((a, b) => a - b)).toEqual(RETRY_DELAYS_MS);
	});
});

describe("shouldReceive", () => {
	const endpoint = { enabled: true, events: ["alert.created"], brandIds: [] as string[] };

	it("delivers subscribed events, for every brand unless narrowed", () => {
		expect(shouldReceive(endpoint, { type: "alert.created", brandId: "b1" })).toBe(true);
		expect(shouldReceive(endpoint, { type: "kit.applied", brandId: "b1" })).toBe(false);
		expect(shouldReceive({ ...endpoint, brandIds: ["b2"] }, { type: "alert.created", brandId: "b1" })).toBe(false);
		expect(shouldReceive({ ...endpoint, enabled: false }, { type: "alert.created", brandId: "b1" })).toBe(false);
	});
});

describe("detection rules", () => {
	it("announces a prompt only when its state changes from a known one", () => {
		const events = promptChangeEvents(
			[
				{ brandId: "b", promptId: "p1", prompt: "one", mentioned: true },
				{ brandId: "b", promptId: "p2", prompt: "two", mentioned: false },
				{ brandId: "b", promptId: "p3", prompt: "three", mentioned: true },
				{ brandId: "b", promptId: "p4", prompt: "four", mentioned: true },
			],
			new Map([
				["p1", false],
				["p2", true],
				["p3", true],
			]),
			NOW,
		);
		expect(events.map((event) => [event.type, event.data.promptId])).toEqual([
			["prompt.won", "p1"],
			["prompt.lost", "p2"],
		]);
	});

	it("reports a weekly drop of ten points or more, once per ISO week", () => {
		const figures = { visibility: 0.2, previousVisibility: 0.35, visibilityDelta: -15 };
		const event = visibilityDropEvent("b", figures, NOW);
		expect(event?.dedupeKey).toBe("visibility:b:2026-W50");
		expect(visibilityDropEvent("b", { ...figures, visibilityDelta: -9.9 }, NOW)).toBeNull();
		expect(visibilityDropEvent("b", { ...figures, visibilityDelta: null }, NOW)).toBeNull();
		expect(isoWeek(new Date("2027-01-01T00:00:00Z"))).toBe("2026-W53");
	});
});
