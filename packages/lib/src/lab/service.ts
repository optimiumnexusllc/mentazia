import { parseScrapeTargets } from "@workspace/config/scrape-targets";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { completeStructured, llmMode } from "../content/llm";
import { brandMarket } from "../content/market";
import { db } from "../db/db";
import { brands, citations, competitors, prompts } from "../db/schema";
import { contentDrafts } from "../db/schema-content";
import { type LabPageInput, labTests, labUsage } from "../db/schema-lab";
import { getOrgEntitlements, withQuotaLock } from "../entitlements";
import { mentionConfigFrom } from "../mentions";
import { getProvider, type ModelConfig, type Provider } from "../providers";
import { bareHost, onDomain } from "../search-engines/ranks";
import { decodeEntities } from "../site-audit/html";
import { safeFetch } from "../site-audit/safe-fetch";
import { conversationTargets } from "./conversations";
import { labCallsUsed, labMonthlyLimit } from "./quota";
import {
	type ExplainInput,
	explanationPrompt,
	explanationSchema,
	type LabResult,
	MAX_COMPETING_SOURCES,
	MAX_MODELS,
	MAX_QUESTIONS,
	MAX_TRIALS,
	plainExplanation,
	plannedCalls,
	type SimSource,
	type SimulationDeps,
	SOURCE_CHARS,
	simulateQuestion,
	truncate,
} from "./simulate";

export const LAB_SIMULATION_QUEUE = "lab-simulation";
const SOURCES_DAYS = 60;
const DAY_MS = 86_400_000;
const FETCH_TIMEOUT_MS = 10_000;
const FETCH_MAX_BYTES = 1_500_000;
const ERROR_CHARS = 500;
const HTTP_OK_FROM = 200;
const HTTP_OK_TO = 300;
/** Asking the same few pages more than this adds nothing; three tries per URL is plenty. */
const CANDIDATE_FACTOR = 3;

export class LabQuotaError extends Error {
	constructor(
		public readonly limit: number,
		public readonly used: number,
		public readonly needed: number,
	) {
		super("lab-quota");
	}
}

export class LabInputError extends Error {}

export interface LabTestInput {
	page: LabPageInput;
	baseline: LabPageInput | null;
	draftId: string | null;
	questions: { text: string; promptId: string | null }[];
	trials: number;
}

/** Models the lab can ask: the configured direct APIs, one target per model. */
export function labTargets(
	configs: ModelConfig[] = safeTargets(),
	providerFor: (id: string) => Provider = getProvider,
): ModelConfig[] {
	return conversationTargets(configs, providerFor).supported.slice(0, MAX_MODELS);
}

function safeTargets(): ModelConfig[] {
	try {
		return parseScrapeTargets(process.env.SCRAPE_TARGETS);
	} catch {
		return [];
	}
}

export async function createLabTest(
	brandId: string,
	userId: string | null,
	input: LabTestInput,
	targets: ModelConfig[] = labTargets(),
	now = new Date(),
): Promise<string> {
	if (targets.length === 0) throw new LabInputError("no-models");
	if (!input.page.text.trim()) throw new LabInputError("empty-page");
	const questions = input.questions.filter((q) => q.text.trim()).slice(0, MAX_QUESTIONS);
	if (questions.length === 0) throw new LabInputError("no-questions");
	const trials = Math.min(MAX_TRIALS, Math.max(1, Math.round(input.trials)));
	const calls = plannedCalls({
		questions: questions.length,
		models: targets.length,
		trials,
		baseline: Boolean(input.baseline?.text.trim()),
	});
	const [brand] = await db
		.select({ organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) throw new LabInputError("brand");
	return withQuotaLock(brand.organizationId, async (tx) => {
		const limit = labMonthlyLimit(await getOrgEntitlements(brand.organizationId, { conn: tx }));
		const used = await labCallsUsed(brand.organizationId, now, tx);
		if (limit !== null && used + calls > limit) throw new LabQuotaError(limit, used, calls);
		const [row] = await tx
			.insert(labTests)
			.values({
				brandId,
				page: input.page,
				baseline: input.baseline?.text.trim() ? input.baseline : null,
				draftId: input.draftId,
				questions,
				trials,
				calls,
				createdBy: userId,
				createdAt: now,
			})
			.returning({ id: labTests.id });
		if (!row) throw new LabInputError("insert");
		await tx
			.insert(labUsage)
			.values({ organizationId: brand.organizationId, brandId, calls, testId: row.id, createdAt: now });
		return row.id;
	});
}

/** A non-text element with its content: matches "<nav>…</nav>" and "<script src=x></script>", not "<p>…</p>". */
const CHROME_ELEMENT = /<(script|style|noscript|nav|footer|header|svg|form)\b[\s\S]*?<\/\1>/gi;
/** Any tag: matches "<p class=a>" and "</p>", not "a < b". */
const TAG = /<[^>]+>/g;
/** Runs of white space: turns "a  \n b" into "a b". */
const WHITESPACE = /\s+/g;
const RECENT_TESTS = 30;

/** Visible text of a page, scripts and page chrome removed. */
export function pageText(html: string): string {
	return decodeEntities(html.replace(CHROME_ELEMENT, " ").replace(TAG, " ")).replace(WHITESPACE, " ").trim();
}

export type PageFetcher = (url: string) => Promise<string | null>;

const fetchPageText: PageFetcher = async (url) => {
	const page = await safeFetch(new URL(url), {
		accept: "text/html,*/*",
		timeoutMs: FETCH_TIMEOUT_MS,
		maxBytes: FETCH_MAX_BYTES,
	}).catch(() => null);
	if (!page || page.status < HTTP_OK_FROM || page.status >= HTTP_OK_TO) return null;
	return truncate(pageText(page.body), SOURCE_CHARS);
};

/** The pages AI cites today for this question (or, for a free question, for the brand), outside the brand's own site. */
export async function competingSources(
	brandId: string,
	promptId: string | null,
	exclude: readonly string[],
	fetcher: PageFetcher = fetchPageText,
	now = new Date(),
): Promise<SimSource[]> {
	const since = new Date(now.getTime() - SOURCES_DAYS * DAY_MS);
	const filters = [eq(citations.brandId, brandId), gte(citations.createdAt, since)];
	if (promptId) filters.push(eq(citations.promptId, promptId));
	const rows = await db
		.select({ url: citations.url, domain: citations.domain, title: sql<string | null>`max(${citations.title})` })
		.from(citations)
		.where(and(...filters))
		.groupBy(citations.url, citations.domain)
		.orderBy(desc(sql`count(*)`))
		.limit(MAX_COMPETING_SOURCES * CANDIDATE_FACTOR);
	const candidates = rows.filter((row) => !onDomain(row.domain || row.url, exclude));
	const fetched = await Promise.all(
		candidates.map(async (row) => ({ row, text: await fetcher(row.url).catch(() => null) })),
	);
	return fetched
		.filter((entry): entry is { row: (typeof rows)[number]; text: string } => Boolean(entry.text))
		.slice(0, MAX_COMPETING_SOURCES)
		.map(({ row, text }) => ({ title: row.title ?? bareHost(row.url), url: row.url, text }));
}

export interface RunLabDeps extends Omit<SimulationDeps, "providerFor"> {
	providerFor?: (id: string) => Provider;
	targets?: ModelConfig[];
	fetcher?: PageFetcher;
	explainWith?: (input: ExplainInput) => Promise<{ explanation: string; suggestions: string[] }>;
}

/** One completion over the evidence by the deployment's research model; the plain reading without one. */
export async function explainWithLlm(input: ExplainInput): Promise<{ explanation: string; suggestions: string[] }> {
	if (llmMode() !== "live") return plainExplanation(input);
	const { object } = await completeStructured(explanationPrompt(input), explanationSchema);
	return object;
}

async function giveBack(testId: string): Promise<void> {
	await db.delete(labUsage).where(eq(labUsage.testId, testId));
}

export async function runLabTest(testId: string, deps: RunLabDeps = {}): Promise<LabResult | null> {
	const [test] = await db.select().from(labTests).where(eq(labTests.id, testId)).limit(1);
	if (!test || test.status === "done") return null;
	await db.update(labTests).set({ status: "running" }).where(eq(labTests.id, testId));
	try {
		const [brand] = await db.select().from(brands).where(eq(brands.id, test.brandId)).limit(1);
		if (!brand) throw new Error("Brand not found");
		const [rivals, place] = await Promise.all([
			db.select().from(competitors).where(eq(competitors.brandId, brand.id)),
			brandMarket(brand.id),
		]);
		const config = mentionConfigFrom(brand, rivals);
		const providerFor = deps.providerFor ?? getProvider;
		const targets = deps.targets ?? labTargets(undefined, providerFor);
		const own = [brand.website, ...brand.additionalDomains].map(bareHost).filter(Boolean);
		const questions = await Promise.all(
			test.questions.map(async (question) =>
				simulateQuestion(
					{
						question: question.text,
						promptId: question.promptId,
						page: test.page,
						baseline: test.baseline,
						competing: await competingSources(brand.id, question.promptId, own, deps.fetcher),
						targets,
						trials: test.trials,
						config,
						language: place.language,
					},
					{ providerFor, analyzer: deps.analyzer, explain: deps.explainWith ?? deps.explain ?? explainWithLlm },
				),
			),
		);
		const result: LabResult = { questions, models: targets.map((t) => t.model), trials: test.trials, simulated: true };
		await db.update(labTests).set({ status: "done", result, finishedAt: new Date() }).where(eq(labTests.id, testId));
		return result;
	} catch (error) {
		const message = (error instanceof Error ? error.message : String(error)).slice(0, ERROR_CHARS);
		await db
			.update(labTests)
			.set({ status: "failed", error: message, finishedAt: new Date() })
			.where(eq(labTests.id, testId));
		await giveBack(testId);
		throw error;
	}
}

export async function listLabTests(brandId: string) {
	return db
		.select({
			id: labTests.id,
			status: labTests.status,
			page: labTests.page,
			questions: labTests.questions,
			trials: labTests.trials,
			calls: labTests.calls,
			createdAt: labTests.createdAt,
			finishedAt: labTests.finishedAt,
		})
		.from(labTests)
		.where(eq(labTests.brandId, brandId))
		.orderBy(desc(labTests.createdAt))
		.limit(RECENT_TESTS);
}

export async function getLabTest(brandId: string, id: string) {
	const [row] = await db
		.select()
		.from(labTests)
		.where(and(eq(labTests.brandId, brandId), eq(labTests.id, id)))
		.limit(1);
	return row ?? null;
}

/** A test that never reached the worker: removed, and its calls given back. */
export async function cancelLabTest(brandId: string, id: string): Promise<void> {
	const test = await getLabTest(brandId, id);
	if (!test) return;
	await giveBack(id);
	await db.delete(labTests).where(eq(labTests.id, id));
}

export async function deleteLabTest(brandId: string, id: string): Promise<void> {
	await db.delete(labTests).where(and(eq(labTests.brandId, brandId), eq(labTests.id, id)));
}

/** A draft from the content agent, as a page to test. */
export async function draftAsPage(brandId: string, draftId: string): Promise<LabPageInput | null> {
	const [draft] = await db
		.select({ title: contentDrafts.title, markdown: contentDrafts.markdown, link: contentDrafts.wordpressLink })
		.from(contentDrafts)
		.where(and(eq(contentDrafts.brandId, brandId), eq(contentDrafts.id, draftId)))
		.limit(1);
	return draft ? { title: draft.title, url: draft.link, text: draft.markdown } : null;
}

/** The live page at a URL of the brand's own site, read through safeFetch, as the "before" version. */
export async function livePage(
	brandId: string,
	url: string,
	fetcher: PageFetcher = fetchPageText,
): Promise<LabPageInput | null> {
	const [brand] = await db
		.select({ website: brands.website, additionalDomains: brands.additionalDomains })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) return null;
	const own = [brand.website, ...brand.additionalDomains].map(bareHost).filter(Boolean);
	if (!onDomain(url, own)) throw new LabInputError("not-own-site");
	const text = await fetcher(url);
	return text ? { title: bareHost(url), url, text } : null;
}

export async function brandPromptsForLab(brandId: string) {
	return db
		.select({ id: prompts.id, value: prompts.value })
		.from(prompts)
		.where(and(eq(prompts.brandId, brandId), eq(prompts.enabled, true)))
		.orderBy(prompts.createdAt);
}
