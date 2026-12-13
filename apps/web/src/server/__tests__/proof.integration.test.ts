import { db } from "@workspace/lib/db/db";
import { applyEvents } from "@workspace/lib/db/schema-apply";
import { geoKitItems } from "@workspace/lib/db/schema-kit";
import { caseStudies, caseStudyConsents, integrationCheckRuns } from "@workspace/lib/db/schema-proof";
import { KIT_CATALOG } from "@workspace/lib/kit";
import {
	generateCaseStudy,
	grantConsent,
	listCaseStudies,
	publishCaseStudy,
	publishedCaseStudies,
	withdrawConsent,
} from "@workspace/lib/proof/case-study/store";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
	createBrand,
	createCitation,
	createCompetitor,
	createPrompt,
	createRun,
	deleteBrand,
	rebuildRollups,
} from "@/test/integration/stats-fixtures";

const DAY = 86_400_000;
const now = new Date();
const pivot = new Date(now.getTime() - 40 * DAY);
const admin = { userId: "user-admin", email: "admin@acme.example" };

/** `count` runs spread over a window and its questions, `mentioned` of them naming the brand, the rest a rival. */
async function seedRuns(
	brandId: string,
	promptIds: readonly string[],
	site: string,
	from: Date,
	count: number,
	mentioned: number,
) {
	for (let index = 0; index < count; index++) {
		const promptId = promptIds[index % promptIds.length] as string;
		const at = new Date(from.getTime() + (index / count) * 26 * DAY + 3_600_000);
		const named = index < mentioned;
		const run = await createRun(brandId, promptId, {
			at: at.toISOString(),
			brandMentioned: named,
			competitors: named ? [] : ["Rival"],
		});
		if (named) await createCitation(run, `${site}/offre`);
	}
}

async function seedBrand(name: string, site: string, before: [number, number], after: [number, number]) {
	const brandId = await createBrand({ name, website: site });
	await createCompetitor(brandId, "Rival", ["rival.example"]);
	const promptIds = [];
	for (let index = 0; index < 5; index++) promptIds.push(await createPrompt(brandId));
	await seedRuns(brandId, promptIds, site, new Date(pivot.getTime() - 28 * DAY), ...before);
	await seedRuns(brandId, promptIds, site, new Date(now.getTime() - 28 * DAY), ...after);
	// Added after the pivot: its answers must not enter the comparison.
	await seedRuns(brandId, [await createPrompt(brandId)], site, new Date(now.getTime() - 28 * DAY), 40, 40);
	await rebuildRollups(brandId);
	await db.insert(geoKitItems).values({
		brandId,
		recommendationKey: KIT_CATALOG[0]?.id ?? "x",
		status: "done",
		doneAt: pivot,
	});
	await db.insert(applyEvents).values({
		brandId,
		assetKind: "page",
		assetTitle: `${name} vs Rival : comparatif ${site}/comparatif`,
		action: "apply",
		channel: "wordpress",
		outcome: "ok",
		createdAt: new Date(pivot.getTime() + DAY),
	});
	return brandId;
}

let acme: string;
let other: string;
let thin: string;

beforeAll(async () => {
	acme = await seedBrand("Acme Banque", "https://acme.example", [80, 16], [80, 40]);
	other = await seedBrand("Autre Marque", "https://autre.example", [70, 49], [70, 7]);
	thin = await seedBrand("Petite Marque", "https://petite.example", [10, 1], [80, 40]);
}, 120_000);

afterAll(async () => {
	const ids = [acme, other, thin];
	await db.delete(caseStudies).where(inArray(caseStudies.brandId, ids));
	await db.delete(caseStudyConsents).where(inArray(caseStudyConsents.brandId, ids));
	await db.delete(geoKitItems).where(inArray(geoKitItems.brandId, ids));
	await db.delete(applyEvents).where(inArray(applyEvents.brandId, ids));
	for (const id of ids) await deleteBrand(id);
});

describe("case studies", () => {
	it("cannot be generated without the brand's consent", async () => {
		expect(await generateCaseStudy(acme, {}, "ops")).toEqual({ ok: false, code: "no-consent" });
	});

	it("builds an anonymized study from the brand's own figures only", async () => {
		await grantConsent(
			acme,
			{ naming: "anonymized", anonymizedLabel: "Une banque d’Afrique de l’Ouest", locale: "fr" },
			admin,
		);
		const result = await generateCaseStudy(acme, {}, "ops");
		if (!result.ok) throw new Error(result.code);
		const { data } = result;
		expect(data.sufficient).toBe(true);
		expect(data.displayName).toBe("Une banque d’Afrique de l’Ouest");
		expect(data.periods.pivot).toBe(pivot.toISOString().slice(0, 10));
		expect(data.metrics.find((m) => m.key === "visibility")).toMatchObject({
			before: 0.2,
			after: 0.5,
			sample: { before: 80, after: 80 },
		});
		expect(data.metrics.find((m) => m.key === "share-of-voice")).toMatchObject({ before: 0.2, after: 0.5 });
		expect(data.metrics.find((m) => m.key === "citations")).toMatchObject({ before: 20, after: 50 });
		expect(data.prompts).toBe(5);
		expect(data.actions.map((action) => [action.title.fr, action.channel])).toEqual([
			[KIT_CATALOG[0]?.title.fr, "kit"],
			["Nouvelle page publiée", "WordPress"],
		]);
		const text = JSON.stringify(data);
		expect(text).not.toContain("Acme");
		expect(text).not.toContain("acme.example");
		expect(text).not.toContain("Rival");
		expect(text).not.toContain("Autre");
		expect(result.slug).toMatch(/^une-banque-d-afrique-de-l-ouest-[a-z0-9]{6,}$/);
	});

	it("publishes only consented, sufficient studies, and keeps brands apart", async () => {
		const [study] = await listCaseStudies(acme);
		expect(study).toBeDefined();
		expect(await publishCaseStudy(study?.id ?? "", "ops")).toBeNull();

		await grantConsent(other, { naming: "named", anonymizedLabel: null, locale: "fr" }, admin);
		const otherStudy = await generateCaseStudy(other, {}, "ops");
		if (!otherStudy.ok) throw new Error(otherStudy.code);

		const published = await publishedCaseStudies();
		const ours = published.filter((entry) => [study?.slug, otherStudy.slug].includes(entry.slug));
		expect(ours.map((entry) => entry.slug)).toEqual([study?.slug]);
		expect(await publishedCaseStudies(otherStudy.slug)).toEqual([]);
		expect((await listCaseStudies(acme)).every((entry) => entry.brandId === acme)).toBe(true);
	});

	it("refuses to publish a study that names the brand or a rival, and takes down one already up", async () => {
		const [study] = await listCaseStudies(acme);
		if (!study) throw new Error("no study");
		const leaky = {
			...study.data,
			actions: [
				{ date: "2026-01-01", title: { fr: "Acme Banque vs Rival", en: "Acme Banque vs Rival" }, channel: "kit" },
			],
		};
		await db.update(caseStudies).set({ data: leaky }).where(eq(caseStudies.id, study.id));
		const [shown] = await publishedCaseStudies(study.slug);
		expect(shown?.data.actions[0]?.title.fr).toBe("Changement appliqué sur le site");
		expect(JSON.stringify(shown)).not.toMatch(/Acme|Rival/);

		const relabelled = { ...study.data, displayName: "Acme, une banque", headline: { fr: "Acme", en: "Acme" } };
		await db.update(caseStudies).set({ data: relabelled }).where(eq(caseStudies.id, study.id));
		expect(await publishedCaseStudies(study.slug)).toEqual([]);
		const [row] = await db.select().from(caseStudies).where(eq(caseStudies.id, study.id));
		expect(row?.status).toBe("unpublished");
		expect(await publishCaseStudy(study.id, "ops")).toBe("identifying-text");

		await db.update(caseStudies).set({ data: study.data }).where(eq(caseStudies.id, study.id));
		expect(await publishCaseStudy(study.id, "ops")).toBeNull();
	});

	it("refuses to publish a study whose data is too thin", async () => {
		await grantConsent(thin, { naming: "named", anonymizedLabel: null, locale: "en" }, admin);
		const result = await generateCaseStudy(thin, {}, "ops");
		if (!result.ok) throw new Error(result.code);
		expect(result.data.sufficient).toBe(false);
		expect(result.data.metrics).toEqual([]);
		expect(await publishCaseStudy(result.id, "ops")).toBe("insufficient");
	});

	it("takes a study down when the consent changes or is withdrawn", async () => {
		const [study] = await listCaseStudies(acme);
		await grantConsent(acme, { naming: "named", anonymizedLabel: null, locale: "fr" }, admin);
		expect(await publishedCaseStudies(study?.slug)).toEqual([]);
		expect(await publishCaseStudy(study?.id ?? "", "ops")).toBe("naming-changed");

		const renamed = await generateCaseStudy(acme, {}, "ops");
		if (!renamed.ok) throw new Error(renamed.code);
		expect(renamed.data.displayName).toBe("Acme Banque");
		expect(await publishCaseStudy(renamed.id, "ops")).toBeNull();
		expect(await publishedCaseStudies(renamed.slug)).toHaveLength(1);

		await withdrawConsent(acme, admin.userId);
		expect(await publishedCaseStudies(renamed.slug)).toEqual([]);
		expect(await publishCaseStudy(renamed.id, "ops")).toBe("no-consent");
		const [row] = await db.select().from(caseStudies).where(eq(caseStudies.id, renamed.id));
		expect(row?.status).toBe("unpublished");
	});
});

describe("daily integration check", () => {
	afterAll(async () => {
		await db.delete(integrationCheckRuns).where(eq(integrationCheckRuns.source, "worker"));
		vi.unstubAllEnvs();
	});

	beforeAll(() => {
		for (const name of [
			"CLORO_API_KEY",
			"STRIPE_SECRET_KEY",
			"RESEND_API_KEY",
			"GOOGLE_SERVICE_ACCOUNT_JSON",
			"BING_WEBMASTER_API_KEY",
		]) {
			vi.stubEnv(name, "");
		}
		vi.stubEnv("DATAFORSEO_LOGIN", "ops");
		vi.stubEnv("DATAFORSEO_PASSWORD", "secret-password-123");
		vi.stubEnv("OPERATOR_ALERT_EMAIL", "ops@example.com");
	});

	it("e-mails the operator once when a free probe breaks, not while it stays broken", async () => {
		const { dailyIntegrationCheck } = await import("@workspace/deployment/integration-bench");
		let healthy = true;
		const fetcher = (async (input: RequestInfo | URL) => {
			const url = String(input instanceof Request ? input.url : input);
			if (!url.includes("dataforseo")) return new Response("nope", { status: 404 });
			return healthy
				? Response.json({
						status_code: 20000,
						status_message: "Ok.",
						tasks: [
							{
								status_code: 20000,
								status_message: "Ok.",
								result: [{ login: "ops", money: { total: 9, balance: 50 } }],
							},
						],
					})
				: Response.json({ status_code: 40100, status_message: "You are not authorized (secret-password-123)" });
		}) as typeof fetch;
		const sendEmail = vi.fn(async () => undefined);

		const first = await dailyIntegrationCheck({ sendEmail, fetch: fetcher });
		expect(first.run.results.find((r) => r.id === "dataforseo")?.status).toBe("ok");
		const bothRuns = first.broken.map((r) => r.id);

		healthy = false;
		const second = await dailyIntegrationCheck({ sendEmail, fetch: fetcher });
		expect(second.broken.map((r) => r.id)).toEqual(["dataforseo"]);
		expect(sendEmail).toHaveBeenLastCalledWith(
			"ops@example.com",
			expect.objectContaining({ subject: expect.stringContaining("1 intégration") }),
		);
		const content = (sendEmail.mock.calls.at(-1) as unknown as [string, { text: string }])[1];
		expect(content.text).not.toContain("secret-password-123");
		expect(second.run.alertedAt).toBeNull();
		const [stored] = await db.select().from(integrationCheckRuns).where(eq(integrationCheckRuns.id, second.run.id));
		expect(stored?.alertedAt).not.toBeNull();

		const calls = sendEmail.mock.calls.length;
		const third = await dailyIntegrationCheck({ sendEmail, fetch: fetcher });
		expect(third.broken).toEqual([]);
		expect(sendEmail.mock.calls.length).toBe(calls);
		expect(bothRuns).not.toContain("dataforseo");
	});

	it("reports a failure again the next day when its alert could not be sent", async () => {
		const { dailyIntegrationCheck } = await import("@workspace/deployment/integration-bench");
		let healthy = true;
		const fetcher = (async (input: RequestInfo | URL) => {
			const url = String(input instanceof Request ? input.url : input);
			if (!url.includes("dataforseo")) return new Response("nope", { status: 404 });
			return healthy
				? Response.json({
						status_code: 20000,
						status_message: "Ok.",
						tasks: [
							{
								status_code: 20000,
								status_message: "Ok.",
								result: [{ login: "ops", money: { total: 9, balance: 50 } }],
							},
						],
					})
				: Response.json({ status_code: 40100, status_message: "You are not authorized" });
		}) as typeof fetch;
		const failing = vi.fn(async () => {
			throw new Error("mail provider down");
		});
		const working = vi.fn(async () => undefined);

		const up = await dailyIntegrationCheck({ sendEmail: working, fetch: fetcher });
		expect(up.run.results.find((r) => r.id === "dataforseo")?.status).toBe("ok");
		healthy = false;
		const down = await dailyIntegrationCheck({ sendEmail: failing, fetch: fetcher });
		expect(down).toMatchObject({ alerted: 0 });
		expect(down.broken.map((r) => r.id)).toEqual(["dataforseo"]);
		const silent = await dailyIntegrationCheck({ fetch: fetcher });
		expect(silent.broken.map((r) => r.id)).toEqual(["dataforseo"]);

		const retried = await dailyIntegrationCheck({ sendEmail: working, fetch: fetcher });
		expect(retried.broken.map((r) => r.id)).toEqual(["dataforseo"]);
		expect(retried.alerted).toBe(1);
		expect((await dailyIntegrationCheck({ sendEmail: working, fetch: fetcher })).broken).toEqual([]);

		healthy = true;
		await dailyIntegrationCheck({ sendEmail: working, fetch: fetcher });
		healthy = false;
		const again = await dailyIntegrationCheck({ sendEmail: working, fetch: fetcher });
		expect(again.broken.map((r) => r.id)).toEqual(["dataforseo"]);
	});
});

describe("barometer", () => {
	it("reads each public question once per engine within the monthly budget, then publishes a sufficient month", async () => {
		const { savePanel, deletePanel, publicBarometers } = await import("@workspace/lib/proof/barometer/store");
		const { runBarometer } = await import("@workspace/lib/proof/barometer/run");
		const slug = `mobile-money-${Date.now()}`;
		const panelId = await savePanel({
			slug,
			sectorFr: "Mobile money",
			sectorEn: "Mobile money",
			country: "SN",
			language: "fr",
			prompts: Array.from(
				{ length: 20 },
				(_, index) => `Quel service de paiement mobile choisir au Sénégal ? (${index})`,
			),
			brands: [
				{ name: "Wave", aliases: [] },
				{ name: "Orange Money", aliases: ["OM"] },
			],
			enabled: true,
		});
		try {
			const env = { BAROMETER_MAX_CALLS_PER_MONTH: "25" };
			const targets = [
				{ model: "chatgpt", provider: "cloro", webSearch: true },
				{ model: "gemini", provider: "cloro", webSearch: true },
			];
			const asked: string[] = [];
			const ask = async (target: { model: string }, prompt: string, locale: { country: string }) => {
				asked.push(`${target.model} ${locale.country} ${prompt}`);
				const even = Number(prompt.match(/\((\d+)\)/)?.[1]) % 2 === 0;
				return { text: even ? "Wave, puis OM." : "Wave.", localization: "native" };
			};
			const now = new Date("2031-01-03T05:00:00Z");

			const first = await runBarometer({ now, panelId, ask, targets, env });
			expect(first).toMatchObject({ calls: 25, skippedForBudget: 15 });
			expect(asked.every((entry) => entry.includes(" SN "))).toBe(true);
			expect(await publicBarometers(slug)).toEqual([]);

			const next = await runBarometer({ now, panelId, ask, targets, env: { BAROMETER_MAX_CALLS_PER_MONTH: "100" } });
			expect(next).toMatchObject({ calls: 15, skippedForBudget: 0 });
			const again = await runBarometer({ now, panelId, ask, targets, env: { BAROMETER_MAX_CALLS_PER_MONTH: "100" } });
			expect(again.calls).toBe(0);

			const [published] = await publicBarometers(slug);
			expect(published?.snapshot).toMatchObject({ month: "2031-01", answers: 40, prompts: 20, sufficient: true });
			expect(published?.snapshot.brands.map((brand) => [brand.name, brand.mentions])).toEqual([
				["Wave", 40],
				["Orange Money", 20],
			]);
		} finally {
			await deletePanel(panelId);
		}
	});

	it("asks a failed read again on a later run, in the same row, and counts every attempt against the budget", async () => {
		const { savePanel, deletePanel, publicBarometers } = await import("@workspace/lib/proof/barometer/store");
		const { runBarometer } = await import("@workspace/lib/proof/barometer/run");
		const { barometerAnswers } = await import("@workspace/lib/db/schema-proof");
		const slug = `retries-${Date.now()}`;
		const panelId = await savePanel({
			slug,
			sectorFr: "Assurance",
			sectorEn: "Insurance",
			country: "CI",
			language: "fr",
			prompts: Array.from({ length: 20 }, (_, index) => `Quelle assurance auto choisir à Abidjan ? (${index})`),
			brands: [{ name: "Assur", aliases: [] }],
			enabled: true,
		});
		try {
			const targets = [
				{ model: "chatgpt", provider: "cloro", webSearch: true },
				{ model: "gemini", provider: "cloro", webSearch: true },
			];
			let down = true;
			const ask = async (target: { model: string }) => {
				if (down && target.model === "gemini") throw new Error("provider unavailable");
				return { text: "Assur est souvent cité.", localization: "native" };
			};
			const now = new Date("2032-03-02T05:00:00Z");
			const env = { BAROMETER_MAX_CALLS_PER_MONTH: "100" };

			expect(await runBarometer({ now, panelId, ask, targets, env })).toMatchObject({ calls: 40 });
			expect(await publicBarometers(slug)).toEqual([]);

			down = false;
			const retry = await runBarometer({ now, panelId, ask, targets, env });
			expect(retry).toMatchObject({ calls: 20, skippedForBudget: 0 });
			const rows = await db.select().from(barometerAnswers).where(eq(barometerAnswers.panelId, panelId));
			expect(rows).toHaveLength(40);
			expect(rows.filter((row) => row.error !== null)).toEqual([]);
			expect(rows.filter((row) => row.attempts === 2)).toHaveLength(20);
			expect((await publicBarometers(slug))[0]?.snapshot).toMatchObject({ answers: 40, prompts: 20 });

			const capped = await runBarometer({ now, panelId, ask, targets, env: { BAROMETER_MAX_CALLS_PER_MONTH: "60" } });
			expect(capped.calls).toBe(0);
		} finally {
			await deletePanel(panelId);
		}
	});
});
