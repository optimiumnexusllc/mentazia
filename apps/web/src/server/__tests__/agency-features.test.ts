import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	entitlements: { unlimited: false, planKey: "starter" as string | null },
	rows: [] as unknown[],
}));

vi.mock("@workspace/lib/db/db", () => {
	const chain: Record<string | symbol, unknown> = new Proxy(
		{},
		{
			get(_target, prop) {
				if (prop === "then") return (resolve: (rows: unknown[]) => unknown) => resolve(state.rows);
				return () => chain;
			},
		},
	);
	return { db: chain };
});

vi.mock("@workspace/lib/entitlements", () => ({ getOrgEntitlements: async () => state.entitlements }));

const { decodeLogo, reportBranding, whiteLabelAllowed, writeBranding } = await import("../white-label");
const { emailConfigured } = await import("../notifications");

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");

const input = {
	organizationId: "org_1",
	agencyName: "Lumière",
	logoDataUrl: null,
	color: "#0f766e",
	website: "",
	contactEmail: "",
	footerNote: "",
	hidePoweredBy: true,
};

beforeEach(() => {
	state.entitlements = { unlimited: false, planKey: "starter" };
	state.rows = [];
});

describe("decodeLogo", () => {
	it("accepts PNG and JPEG by magic number", () => {
		expect(decodeLogo(`data:image/png;base64,${PNG}`)?.type).toBe("png");
		expect(decodeLogo(`data:image/jpeg;base64,${JPG}`)?.type).toBe("jpg");
	});

	it("rejects a mislabeled, empty, oversized or foreign image", () => {
		expect(decodeLogo(`data:image/png;base64,${JPG}`)?.type).toBe("jpg");
		expect(decodeLogo(`data:image/png;base64,${Buffer.from("GIF89a").toString("base64")}`)).toBeNull();
		expect(decodeLogo("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
		expect(decodeLogo("https://example.com/logo.png")).toBeNull();
		expect(decodeLogo(null)).toBeNull();
		const big = Buffer.alloc(301 * 1024, 0);
		big.set([0x89, 0x50, 0x4e, 0x47]);
		expect(decodeLogo(`data:image/png;base64,${big.toString("base64")}`)).toBeNull();
	});
});

describe("white-label plan gate", () => {
	it("is included in Pro, Business and custom plans and outside cloud", async () => {
		expect(await whiteLabelAllowed("org_1")).toBe(false);
		for (const planKey of ["pro", "business", "custom"]) {
			state.entitlements = { unlimited: false, planKey };
			expect(await whiteLabelAllowed("org_1")).toBe(true);
		}
		state.entitlements = { unlimited: true, planKey: null };
		expect(await whiteLabelAllowed("org_1")).toBe(true);
	});

	it("refuses writes from members and from plans without it", async () => {
		state.entitlements = { unlimited: false, planKey: "pro" };
		await expect(writeBranding(input, "member")).rejects.toThrow();
		state.entitlements = { unlimited: false, planKey: "basic" };
		await expect(writeBranding(input, "owner")).rejects.toThrow();
	});

	it("rejects an invalid logo even when allowed", async () => {
		state.entitlements = { unlimited: false, planKey: "pro" };
		await expect(writeBranding({ ...input, logoDataUrl: "data:image/png;base64,AAAA" }, "admin")).rejects.toThrow();
	});

	it("prints Mentazia's identity when the plan lapses", async () => {
		state.rows = [{ ...input, logoDataUrl: null, hidePoweredBy: true }];
		expect(await reportBranding("org_1")).toEqual({ agencyName: "", color: "#4338ca", poweredBy: true });
		state.entitlements = { unlimited: false, planKey: "business" };
		const branding = await reportBranding("org_1");
		expect(branding.agencyName).toBe("Lumière");
		expect(branding.poweredBy).toBe(false);
	});
});

describe("emailConfigured", () => {
	it("needs Resend and a mode that sends e-mail", () => {
		const env = { RESEND_API_KEY: "re_x", RESEND_FROM_EMAIL: "a@b.c" };
		expect(emailConfigured({ ...env, DEPLOYMENT_MODE: "cloud" })).toBe(true);
		expect(emailConfigured({ ...env, DEPLOYMENT_MODE: "demo" })).toBe(false);
		expect(emailConfigured({ DEPLOYMENT_MODE: "cloud" })).toBe(false);
	});
});
