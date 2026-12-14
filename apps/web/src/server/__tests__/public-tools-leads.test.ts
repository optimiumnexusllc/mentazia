import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { describe, expect, it, vi } from "vitest";

const QUERY_ERROR = 'Failed query: insert into "audit_leads" values ($1)\nparams: awa@example.com';

vi.mock("@workspace/lib/db/db", () => ({
	db: {
		insert: () => ({
			values: async () => {
				throw new Error(QUERY_ERROR);
			},
		}),
	},
}));

vi.mock("../public-limits", async (importOriginal) => ({
	...(await importOriginal<typeof import("../public-limits")>()),
	allHaveRoom: async () => true,
	hasRoom: async () => true,
	takeSlot: async () => true,
	takeSlots: async () => true,
}));

const { runPublicAudit } = await import("../site-audit");
const { runPublicAiCheck } = await import("../ai-check");

const SCORE = 64;

const auditResult: SiteAuditResult = {
	url: "https://acme.example/",
	finalUrl: "https://acme.example/",
	auditedAt: "2026-12-14T10:00:00.000Z",
	score: SCORE,
	grade: "C",
	checks: [],
	crawlers: [],
};

describe("free tools when their lead cannot be saved", () => {
	it("still give the visitor their audit, and log the database error instead of showing it", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const result = await runPublicAudit(
			{ url: "acme.example", email: "awa@example.com", clientKey: "203.0.113.7" },
			{ audit: async () => auditResult },
		);
		expect(result.score).toBe(SCORE);
		expect(String(logged.mock.calls[0]?.[1])).toContain("Failed query");
		logged.mockRestore();
	});

	it("still give the visitor their AI check", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const result = await runPublicAiCheck(
			{ brandName: "Acme", website: "", need: "banque", email: "awa@example.com", clientKey: "203.0.113.7" },
			{
				targets: [{ provider: "stub", model: "chatgpt", webSearch: false }] as never,
				run: async () => ({
					question: "q",
					brandName: "Acme",
					website: "",
					score: SCORE,
					engines: [],
					checkedAt: "2026-12-14T10:00:00.000Z",
				}),
			},
		);
		expect(result.score).toBe(SCORE);
		expect(logged).toHaveBeenCalled();
		logged.mockRestore();
	});
});
