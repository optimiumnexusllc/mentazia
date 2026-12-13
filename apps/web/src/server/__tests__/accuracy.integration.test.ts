import { stubFactChecker } from "@workspace/lib/facts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const { createBrand, createCitation, createPrompt, createRun, deleteBrand } = await import(
	"@/test/integration/stats-fixtures"
);
const facts = await import("@workspace/lib/facts");
const { openAccuracyErrors } = await import("@/server/accuracy-core");

const WRONG = "Le téléphone d'Acme est le +225 01 02 03 04 05.";
const RIGHT = "Pour joindre Acme, le téléphone est le +225 27 20 00 00 00.";

let brandId: string;
let promptId: string;
let emptyBrandId: string;

const HOUR_MS = 3_600_000;
const hourAfter = (iso: string) => new Date(new Date(iso).getTime() + HOUR_MS);

async function answer(at: string, text: string, model = "chatgpt", sources: string[] = []) {
	const run = await createRun(brandId, promptId, { at, brandMentioned: true, text, model });
	for (const [index, url] of sources.entries()) await createCitation(run, url, { index: index + 1 });
	const result = await facts.verifyRuns(brandId, [run.id], { checker: stubFactChecker, now: hourAfter(at) });
	return { run, result };
}

async function theError() {
	const [error] = await facts.listErrors(brandId, {
		statuses: ["new", "fixing", "fixed", "ignored", "false_positive"],
	});
	return error;
}

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme", website: "https://acme.example" });
	emptyBrandId = await createBrand({ name: "Empty" });
	promptId = await createPrompt(brandId, { value: "Comment contacter Acme ?" });
	await facts.saveFacts(brandId, [
		{ category: "phone", label: "Téléphone", value: "+225 27 20 00 00 00", importance: "high" },
		{ category: "headquarters", label: "Siège", value: "Abidjan, Plateau" },
	]);
});

afterAll(async () => {
	await deleteBrand(brandId);
	await deleteBrand(emptyBrandId);
});

describe("fact sheet", () => {
	it("keeps fact ids across saves and drops the facts left out", async () => {
		const before = await facts.listFacts(brandId);
		const phone = before.find((fact) => fact.label === "Téléphone");
		if (!phone) throw new Error("the phone fact was not saved");
		await facts.saveFacts(brandId, [
			{ id: phone.id, category: "phone", label: phone.label, value: phone.value, importance: "high" },
			{ category: "price", label: "Prix de l'offre Pro", value: "25 000 FCFA" },
		]);
		const after = await facts.listFacts(brandId);
		expect(after.map((fact) => fact.label)).toEqual(["Téléphone", "Prix de l'offre Pro"]);
		expect(after[0].id).toBe(phone.id);
		expect(after[0].updatedAt).toBe(phone.updatedAt);
	});

	it("checks nothing for a brand without facts", async () => {
		const prompt = await createPrompt(emptyBrandId);
		const run = await createRun(emptyBrandId, prompt, {
			at: "2026-12-01T08:00:00Z",
			brandMentioned: true,
			text: WRONG,
		});
		const result = await facts.verifyRuns(emptyBrandId, [run.id], {
			checker: stubFactChecker,
			now: hourAfter("2026-12-01T08:00:00Z"),
		});
		expect(result.checked).toBe(0);
		expect(result.skipped[run.id]).toBe("no-facts");
	});
});

describe("from a wrong answer to a fixed error", () => {
	it("files a contradicted answer as a new error, with its excerpt and cited sources", async () => {
		const { run, result } = await answer("2026-12-01T08:00:00Z", WRONG, "chatgpt", [
			"https://www.annuaire.example/acme",
			"https://blog.example/post",
		]);
		expect(result).toMatchObject({ checked: 1, contradictions: 1, failed: 0 });

		const error = await theError();
		expect(error).toMatchObject({
			factLabel: "Téléphone",
			expected: "+225 27 20 00 00 00",
			importance: "high",
			status: "new",
			occurrences: 1,
			models: ["chatgpt"],
		});
		const detail = await facts.errorDetail(brandId, error.id);
		expect(detail?.occurrences).toEqual([
			expect.objectContaining({
				runId: run.id,
				model: "chatgpt",
				excerpt: WRONG,
				question: "Comment contacter Acme ?",
			}),
		]);

		const again = await facts.verifyRuns(brandId, [run.id], {
			checker: stubFactChecker,
			now: hourAfter("2026-12-01T08:00:00Z"),
		});
		expect(again.checked).toBe(0);
		expect(again.skipped[run.id]).toBe("already-checked");
	});

	it("groups the same wrong value from another model into the same error", async () => {
		await answer("2026-12-02T08:00:00Z", WRONG, "gemini", ["https://annuaire.example/fiche"]);
		const error = await theError();
		expect(error.occurrences).toBe(2);
		expect(error.models.sort()).toEqual(["chatgpt", "gemini"]);
		expect(error.sources[0]).toEqual({ domain: "annuaire.example", count: 2 });

		const served = await openAccuracyErrors(brandId);
		expect(served.errors).toHaveLength(1);
		expect(served.errors[0].likelySources[0]).toEqual({ domain: "annuaire.example", answers: 2 });
	});

	it("marks it fixed after three collection days without it, and reopens it when it comes back", async () => {
		await answer("2026-12-03T08:00:00Z", RIGHT);
		await answer("2026-12-03T15:00:00Z", RIGHT);
		await answer("2026-12-04T08:00:00Z", RIGHT);
		expect((await theError()).status).toBe("new");
		await answer("2026-12-05T08:00:00Z", RIGHT);
		expect((await theError()).status).toBe("fixed");

		await answer("2026-12-06T08:00:00Z", WRONG, "perplexity");
		const reopened = await theError();
		expect(reopened.status).toBe("new");
		expect(reopened.occurrences).toBe(3);
	});

	it("measures accuracy per model and lets people change a status", async () => {
		const overview = await facts.accuracyOverview(brandId, { now: new Date("2026-12-07T00:00:00Z") });
		const chatgpt = overview.models.find((row) => row.model === "chatgpt");
		expect(chatgpt).toMatchObject({ answers: 5, supported: 4, contradicted: 1, rate: 0.8 });

		const error = await theError();
		expect(await facts.setErrorStatus(brandId, error.id, "false_positive")).toBe(true);
		expect(await facts.setErrorStatus(brandId, error.id, "false_positive")).toBe(false);
		expect(await facts.setErrorStatus(emptyBrandId, error.id, "new")).toBe(false);
		expect(await facts.listErrors(brandId)).toEqual([]);
	});
});

describe("clean days", () => {
	let otherBrandId: string;
	let askedPromptId: string;
	let unrelatedPromptId: string;

	async function answerTo(prompt: string, at: string, text: string) {
		const run = await createRun(otherBrandId, prompt, { at, brandMentioned: true, text, model: "chatgpt" });
		await facts.verifyRuns(otherBrandId, [run.id], { checker: stubFactChecker, now: hourAfter(at) });
	}

	async function status() {
		const [error] = await facts.listErrors(otherBrandId, { statuses: ["new", "fixing", "fixed"] });
		return error?.status;
	}

	beforeAll(async () => {
		otherBrandId = await createBrand({ name: "Acme", website: "https://acme-clean.example" });
		askedPromptId = await createPrompt(otherBrandId, { value: "Comment contacter Acme ?" });
		unrelatedPromptId = await createPrompt(otherBrandId, { value: "Où se trouve Acme ?" });
		await facts.saveFacts(otherBrandId, [
			{ category: "phone", label: "Téléphone", value: "+225 27 20 00 00 00", importance: "high" },
		]);
	});

	afterAll(async () => {
		await deleteBrand(otherBrandId);
	});

	it("count only answers to the question where the error was seen", async () => {
		await answerTo(askedPromptId, "2026-12-01T08:00:00Z", WRONG);
		for (const day of ["02", "03", "04", "05"]) await answerTo(unrelatedPromptId, `2026-12-${day}T08:00:00Z`, RIGHT);
		expect(await status()).toBe("new");

		for (const day of ["06", "07", "08"]) await answerTo(askedPromptId, `2026-12-${day}T08:00:00Z`, RIGHT);
		expect(await status()).toBe("fixed");
	});
});

describe("daily budget", () => {
	let budgetBrandId: string;
	let budgetPromptId: string;

	beforeAll(async () => {
		budgetBrandId = await createBrand({ name: "Acme", website: "https://acme-budget.example" });
		budgetPromptId = await createPrompt(budgetBrandId, { value: "Comment contacter Acme ?" });
		await facts.saveFacts(budgetBrandId, [{ category: "phone", label: "Téléphone", value: "+225 27 20 00 00 00" }]);
	});

	afterAll(async () => {
		await deleteBrand(budgetBrandId);
	});

	it("holds when two jobs check the same brand at once", async () => {
		const at = "2026-12-01T08:00:00Z";
		const runs = await Promise.all(
			[0, 1, 2, 3].map((minute) =>
				createRun(budgetBrandId, budgetPromptId, {
					at: `2026-12-01T08:0${minute}:00Z`,
					brandMentioned: true,
					text: RIGHT,
				}),
			),
		);
		const slow = {
			async check(input: Parameters<typeof stubFactChecker.check>[0]) {
				await new Promise((resolve) => setTimeout(resolve, 50));
				return stubFactChecker.check(input);
			},
		};
		const options = { checker: slow, now: hourAfter(at), limit: 3 };
		const results = await Promise.all([
			facts.verifyRuns(budgetBrandId, [runs[0].id, runs[1].id], options),
			facts.verifyRuns(budgetBrandId, [runs[2].id, runs[3].id], options),
		]);
		expect(results[0].checked + results[1].checked).toBe(3);
	});
});
