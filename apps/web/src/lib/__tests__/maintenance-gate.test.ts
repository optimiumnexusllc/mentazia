import { createHash } from "node:crypto";
import { MAINTENANCE_OFF } from "@workspace/lib/maintenance/state";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../content-security-policy";
import { MAINTENANCE_SCRIPT_HASH, maintenanceResponse } from "../maintenance-gate";

const UNAVAILABLE = 503;
const now = new Date("2026-12-02T10:00:00Z");
const on = { ...MAINTENANCE_OFF, enabled: true, messageFr: "Retour à 18 h", endsAt: new Date("2026-12-02T12:00:00Z") };
const visitor = async () => false;
const admin = async () => true;

function req(path: string, headers: Record<string, string> = {}) {
	return new Request(`https://app.mentazia.com${path}`, { headers: { accept: "text/html", ...headers } });
}

describe("maintenance gate", () => {
	it("lets everything through when off", async () => {
		const response = await maintenanceResponse({
			request: req("/app"),
			settings: MAINTENANCE_OFF,
			onSite: false,
			locale: "fr",
			isAdmin: visitor,
			now,
		});
		expect(response).toBeNull();
	});

	it("shows the page to visitors, with a 503 and Retry-After", async () => {
		const response = await maintenanceResponse({
			request: req("/app/org/x"),
			settings: on,
			onSite: false,
			locale: "fr",
			isAdmin: visitor,
			now,
		});
		expect(response?.status).toBe(UNAVAILABLE);
		expect(response?.headers.get("retry-after")).toBe("7200");
		expect(response?.headers.get("content-type")).toContain("text/html");
		expect(await response?.text()).toContain("Retour à 18 h");
	});

	it("lets administrators through", async () => {
		const response = await maintenanceResponse({
			request: req("/app/org/x"),
			settings: on,
			onSite: false,
			locale: "fr",
			isAdmin: admin,
			now,
		});
		expect(response).toBeNull();
	});

	it("treats a failing session check as a visitor", async () => {
		const response = await maintenanceResponse({
			request: req("/app"),
			settings: on,
			onSite: false,
			locale: "fr",
			isAdmin: () => Promise.reject(new Error("db down")),
			now,
		});
		expect(response?.status).toBe(UNAVAILABLE);
	});

	it("answers JSON to the API", async () => {
		const response = await maintenanceResponse({
			request: req("/api/v1/brands", { accept: "application/json" }),
			settings: on,
			onSite: false,
			locale: "en",
			isAdmin: visitor,
			now,
		});
		expect(response?.status).toBe(UNAVAILABLE);
		expect(await response?.json()).toMatchObject({ error: "maintenance", message: "Retour à 18 h" });
	});

	it("keeps the public site up with the app scope, but not its home page on the app host", async () => {
		const input = { settings: on, locale: "fr" as const, isAdmin: visitor, now };
		expect(await maintenanceResponse({ ...input, request: req("/tarifs"), onSite: false })).toBeNull();
		expect(await maintenanceResponse({ ...input, request: req("/"), onSite: true })).toBeNull();
		expect((await maintenanceResponse({ ...input, request: req("/"), onSite: false }))?.status).toBe(UNAVAILABLE);
	});

	it("keeps the site's Markdown, share images and files up with it during app maintenance", async () => {
		const input = { settings: on, locale: "fr" as const, isAdmin: visitor, now, onSite: true };
		const paths = [
			"/tarifs.md",
			"/index.md",
			"/og/tarifs.png",
			"/llms.txt",
			"/llms-full.txt",
			"/sitemap.xml",
			"/brand-facts.json",
		];
		const responses = await Promise.all(paths.map((path) => maintenanceResponse({ ...input, request: req(path) })));
		expect(responses).toEqual(paths.map(() => null));
		expect((await maintenanceResponse({ ...input, request: req("/app.md") }))?.status).toBe(UNAVAILABLE);
		const all = { ...input, settings: { ...on, scope: "all" as const } };
		expect((await maintenanceResponse({ ...all, request: req("/tarifs.md") }))?.status).toBe(UNAVAILABLE);
	});

	it("ignores a Referer from another site", async () => {
		const response = await maintenanceResponse({
			request: req("/_serverFn/x", { referer: "https://evil.test/tarifs" }),
			settings: on,
			onSite: false,
			locale: "fr",
			isAdmin: visitor,
			now,
		});
		expect(response?.status).toBe(UNAVAILABLE);
	});

	it("runs its local-time script under the app's nonce policy, allowed by hash", async () => {
		const response = await maintenanceResponse({
			request: req("/app"),
			settings: on,
			onSite: false,
			locale: "fr",
			isAdmin: visitor,
			now,
		});
		const html = (await response?.text()) ?? "";
		const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? "");
		expect(scripts).toHaveLength(1);
		const hash = `'sha256-${createHash("sha256")
			.update(scripts[0] ?? "")
			.digest("base64")}'`;
		expect(hash).toBe(MAINTENANCE_SCRIPT_HASH);
		expect(contentSecurityPolicy("abc", [MAINTENANCE_SCRIPT_HASH])).toContain(hash);
	});
});
