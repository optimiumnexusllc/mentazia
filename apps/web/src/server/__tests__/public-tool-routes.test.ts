import { describe, expect, it } from "vitest";
import { Route as servicesFr } from "@/routes/accompagnement-geo";
import { Route as auditFr } from "@/routes/audit";
import { Route as aiCheckEn } from "@/routes/en/ai-check";
import { Route as auditEn } from "@/routes/en/audit";
import { Route as servicesEn } from "@/routes/en/geo-services";
import { Route as aiCheckFr } from "@/routes/test-ia";

const ROUTES = { auditFr, auditEn, aiCheckFr, aiCheckEn, servicesFr, servicesEn };

describe("public tool pages", () => {
	it.each(Object.entries(ROUTES))(
		"%s: a visitor's outcome is sent private, uncached and unindexed, whatever the host",
		async (_, route) => {
			const headers = route.options.headers as (ctx: unknown) => Promise<Record<string, string> | undefined>;
			const withOutcome = await headers({ loaderData: { outcome: { values: {} }, captchaSiteKey: null } });
			expect(withOutcome).toEqual({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" });
			expect(await headers({ loaderData: { outcome: null, captchaSiteKey: null } })).toBeUndefined();
		},
	);
});
