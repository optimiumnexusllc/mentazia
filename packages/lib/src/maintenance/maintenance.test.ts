import { describe, expect, it } from "vitest";
import { escapeHtml, maintenancePageHtml } from "./page";
import {
	DEFAULT_MESSAGES,
	isMaintenanceActive,
	MAINTENANCE_OFF,
	type MaintenanceSettings,
	maintenanceBlocks,
	maintenanceMessage,
	retryAfterSeconds,
	upcomingMaintenance,
} from "./state";

const now = new Date("2026-12-02T10:00:00Z");
const hours = (h: number) => new Date(now.getTime() + h * 3_600_000);
const on: MaintenanceSettings = { ...MAINTENANCE_OFF, enabled: true };
const isPublicPath = (path: string) => path === "/" || path.startsWith("/tarifs") || path.startsWith("/test-ia");
const request = (pathname: string, refererPath: string | null = null) => ({ pathname, refererPath, isPublicPath });

describe("maintenance window", () => {
	it("is off by default", () => {
		expect(isMaintenanceActive(MAINTENANCE_OFF, now)).toBe(false);
	});

	it("is on when switched on, whatever the schedule", () => {
		expect(isMaintenanceActive({ ...on, startsAt: hours(5) }, now)).toBe(true);
	});

	it("follows the scheduled window", () => {
		const scheduled = { ...MAINTENANCE_OFF, startsAt: hours(-1), endsAt: hours(1) };
		expect(isMaintenanceActive(scheduled, now)).toBe(true);
		expect(isMaintenanceActive(scheduled, hours(2))).toBe(false);
		expect(isMaintenanceActive(scheduled, hours(-2))).toBe(false);
		expect(isMaintenanceActive({ ...MAINTENANCE_OFF, startsAt: hours(-1) }, hours(100))).toBe(true);
	});

	it("announces a maintenance starting within a week, not one further away or already running", () => {
		expect(upcomingMaintenance({ ...MAINTENANCE_OFF, startsAt: hours(48) }, now)).toEqual(hours(48));
		expect(upcomingMaintenance({ ...MAINTENANCE_OFF, startsAt: hours(24 * 8) }, now)).toBeNull();
		expect(upcomingMaintenance({ ...on, startsAt: hours(48) }, now)).toBeNull();
	});

	it("tells crawlers when to come back", () => {
		expect(retryAfterSeconds({ ...on, endsAt: hours(2) }, now)).toBe(7200);
		expect(retryAfterSeconds({ ...on, endsAt: hours(-2) }, now)).toBeNull();
		expect(retryAfterSeconds(on, now)).toBeNull();
	});
});

describe("which requests are stopped", () => {
	it("stops nothing when off", () => {
		expect(maintenanceBlocks(MAINTENANCE_OFF, request("/app"), now)).toBe(false);
	});

	it("stops the app but keeps the public site up with the app scope", () => {
		expect(maintenanceBlocks(on, request("/app/org/x"), now)).toBe(true);
		expect(maintenanceBlocks(on, request("/api/v1/brands"), now)).toBe(true);
		expect(maintenanceBlocks(on, request("/tarifs"), now)).toBe(false);
		expect(maintenanceBlocks(on, request("/_serverFn/abc", "/test-ia"), now)).toBe(false);
		expect(maintenanceBlocks(on, request("/_serverFn/abc", "/app/org/x"), now)).toBe(true);
		expect(maintenanceBlocks(on, request("/_serverFn/abc"), now)).toBe(true);
	});

	it("stops the public site too with the all scope", () => {
		const all = { ...on, scope: "all" as const };
		expect(maintenanceBlocks(all, request("/tarifs"), now)).toBe(true);
		expect(maintenanceBlocks(all, request("/_serverFn/abc", "/test-ia"), now)).toBe(true);
	});

	it("keeps sign-in, payment webhooks, static files and embedded badges working", () => {
		const all = { ...on, scope: "all" as const };
		for (const path of [
			"/auth/login",
			"/api/auth/sign-in/email",
			"/api/auth/stripe/webhook",
			"/assets/index-abc.js",
			"/icons/mentazia-icon.svg",
			"/api/badge/tok",
			"/api/unsubscribe",
			"/robots.txt",
		]) {
			expect(maintenanceBlocks(all, request(path), now), path).toBe(false);
		}
		expect(maintenanceBlocks(all, request("/_serverFn/abc", "/auth/login"), now)).toBe(false);
	});
});

describe("maintenance page", () => {
	it("uses the visitor's language, then the other one, then the default", () => {
		expect(maintenanceMessage({ ...on, messageFr: "Bonjour", messageEn: "" }, "en")).toBe("Bonjour");
		expect(maintenanceMessage({ ...on, messageEn: " Hello " }, "en")).toBe("Hello");
		expect(maintenanceMessage(on, "fr")).toBe(DEFAULT_MESSAGES.fr);
	});

	it("escapes the custom message", () => {
		const html = maintenancePageHtml({
			settings: { ...on, messageFr: '<script>alert("x")</script>\nLigne 2' },
			locale: "fr",
			now,
		});
		expect(html).not.toContain("<script>alert");
		expect(html).toContain("&lt;script&gt;");
		expect(html).toContain("<br>Ligne 2");
		expect(html).toContain('<html lang="fr">');
		expect(html).toContain('name="robots" content="noindex"');
	});

	it("shows the expected end in the visitor's language", () => {
		const html = maintenancePageHtml({ settings: { ...on, endsAt: hours(3) }, locale: "en", now });
		expect(html).toContain("Expected back");
		expect(html).toContain("Wednesday");
		expect(html).toContain('datetime="2026-12-02T13:00:00.000Z"');
		expect(html).toContain("13:00 UTC");
		expect(maintenancePageHtml({ settings: on, locale: "fr", now })).toContain("Retour prévu dans quelques instants.");
	});

	it("escapes every special character", () => {
		expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
			"&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
		);
	});
});
