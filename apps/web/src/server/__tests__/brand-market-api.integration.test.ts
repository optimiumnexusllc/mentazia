import { resetDeploymentCache } from "@workspace/deployment";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const API_KEY = "brand-market-admin-key-0123456789abcdef";
const OK = 200;
const BAD_REQUEST = 400;
vi.stubEnv("ADMIN_API_KEYS", API_KEY);
vi.stubEnv("DEPLOYMENT_MODE", "local");
resetDeploymentCache();

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const { Route } = await import("@/routes/api/v1/brands/$brandId");

type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;
const handlers = Route.options.server?.handlers as unknown as Record<string, Handler>;

let brandId: string;

function patch(body: unknown): Promise<Response> {
	const request = new Request(`http://localhost/api/v1/brands/${brandId}`, {
		method: "PATCH",
		headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const handler = handlers.PATCH;
	if (!handler) throw new Error("PATCH handler missing");
	return handler({ request, params: { brandId } });
}

async function stored() {
	return db.query.brands.findFirst({ where: eq(brands.id, brandId) });
}

beforeAll(async () => {
	brandId = await createBrand({ name: "Banque Exemple", website: "https://banque-exemple.ci" });
});

afterAll(async () => {
	await deleteBrand(brandId);
	vi.unstubAllEnvs();
	resetDeploymentCache();
});

describe("PATCH /api/v1/brands/:id with only a language", () => {
	it("refuses a language the deduced country does not offer, and writes nothing", async () => {
		const response = await patch({ aiLanguage: "ja" });
		expect(response.status).toBe(BAD_REQUEST);
		expect((await response.json()).message).toContain("not offered for CI");
		expect((await stored())?.aiLanguage).toBeNull();
	});

	it("checks the language against the stored country", async () => {
		expect((await patch({ aiCountry: "DE", aiLanguage: "de" })).status).toBe(OK);
		const refused = await patch({ aiLanguage: "es" });
		expect(refused.status).toBe(BAD_REQUEST);
		expect((await refused.json()).message).toContain("not offered for DE");
		expect(await stored()).toMatchObject({ aiCountry: "DE", aiLanguage: "de" });

		const accepted = await patch({ aiLanguage: "en" });
		expect(accepted.status).toBe(OK);
		expect(await accepted.json()).toMatchObject({ aiCountry: "DE", aiLanguage: "en" });
	});
});
