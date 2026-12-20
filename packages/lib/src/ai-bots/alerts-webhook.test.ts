import https from "node:https";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendWebhook, setAlertWebhook, WebhookUrlError } from "./alerts-store";

const payload = { event: "ai_bots.alerts" as const, brandId: "b1", sentAt: "2026-12-20T00:00:00Z", alerts: [] };

afterEach(() => {
	vi.restoreAllMocks();
});

describe("Trafic IA alert webhook", () => {
	it.each([
		"https://127.0.0.1/x",
		"https://10.0.0.5/hook",
		"https://172.18.0.4/",
		"https://2130706433/x",
		"https://[::1]/x",
	])("never opens a connection to the private address %s", async (url) => {
		const request = vi.spyOn(https, "request");
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		expect(await sendWebhook(url, "whsec_x", payload)).toBe(false);
		expect(request).not.toHaveBeenCalled();
	});

	it("refuses to save a private address", async () => {
		await expect(setAlertWebhook("b1", "https://10.0.0.5/")).rejects.toBeInstanceOf(WebhookUrlError);
		await expect(
			setAlertWebhook("b1", "https://hooks.example.com/x", async () => [{ address: "192.168.1.10", family: 4 }]),
		).rejects.toBeInstanceOf(WebhookUrlError);
	});
});
