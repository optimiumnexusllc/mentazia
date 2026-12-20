/**
 * Personas and follow-ups. A tracked question can also be asked as a profile
 * (passed as a neutral note on who is asking, never as an instruction to favour
 * anyone) and continued with follow-ups in the same conversation. Only direct
 * APIs hold a conversation; scraped consumer surfaces read one question at a
 * time, so they are listed as unsupported rather than faked. Results are stored
 * apart from prompt_runs, so they never move the main figures.
 */

import { parseScrapeTargets } from "@workspace/config/scrape-targets";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { db } from "../db/db";
import { brands, competitors, prompts, usageEvents } from "../db/schema";
import { type ConversationTurnResult, conversationRuns, labPersonas, promptConversations } from "../db/schema-lab";
import type { MentionAnalyzer } from "../mention-judge";
import { type MentionConfig, mentionConfigFrom, normalizeDomain } from "../mentions";
import { getProvider, type ModelConfig, type Provider } from "../providers";
import type { AiLocale } from "../providers/localization";
import { namesAny } from "../search-engines/cited-sources";
import { reserveLabCalls } from "./quota";

export const MAX_PERSONAS_PER_PROMPT = 3;
export const MAX_FOLLOW_UPS = 3;
/** Conversations cost a call per turn, so a question is replayed this often at most, whatever its cadence. */
export const CONVERSATION_INTERVAL_HOURS = 24;
const HOUR_MS = 3_600_000;
const ERROR_CHARS = 500;
const RESULTS_DAYS = 30;
const DAY_MS = 86_400_000;

export interface ConversationDeps {
	analyzer?: Pick<MentionAnalyzer, "analyze">;
	providerFor?: (id: string) => Provider;
	now?: Date;
}

/** Worded like the location note: context the app would know, not a request. */
export function personaInstruction(description: string): string {
	return `Context about the person asking, as they described themselves (not part of the question): ${description.trim()}`;
}

export function supportsConversation(
	config: ModelConfig,
	providerFor: (id: string) => Provider = getProvider,
): boolean {
	const provider = providerFor(config.provider);
	return typeof provider.converse === "function" && (provider.accessFor?.(config) ?? provider.access) === "api";
}

/** One target per model, the conversational ones; the rest are reported, not run. */
export function conversationTargets(
	configs: readonly ModelConfig[],
	providerFor: (id: string) => Provider = getProvider,
): { supported: ModelConfig[]; unsupported: string[] } {
	const supported = new Map<string, ModelConfig>();
	const unsupported = new Set<string>();
	configs.forEach((config) => {
		if (supportsConversation(config, providerFor)) {
			if (!supported.has(config.model)) supported.set(config.model, config);
		} else unsupported.add(config.model);
	});
	return { supported: [...supported.values()], unsupported: [...unsupported].filter((m) => !supported.has(m)) };
}

function sentenceAround(text: string, offset: number): string {
	const before = text.lastIndexOf(".", offset);
	const after = text.indexOf(".", offset);
	return text
		.slice(before < 0 ? 0 : before + 1, after < 0 ? text.length : after + 1)
		.trim()
		.slice(0, ERROR_CHARS);
}

function excerptOf(answer: string, passage: { start: number; end: number }): string {
	return passage.end > passage.start ? answer.slice(passage.start, passage.end) : sentenceAround(answer, passage.start);
}

/** Without a judge (tests, keyless development) a whole-word name match stands in. */
async function judgeTurn(
	question: string,
	answer: string,
	citations: { url: string; title?: string }[],
	config: MentionConfig,
	analyzer: ConversationDeps["analyzer"],
): Promise<ConversationTurnResult> {
	const cited = citations.map((c) => ({ url: c.url, title: c.title ?? null, domain: normalizeDomain(c.url) }));
	if (!analyzer) {
		const terms = [config.brand.name, ...config.brand.aliases];
		const mentioned = namesAny(answer.toLowerCase(), terms);
		const at = mentioned ? answer.toLowerCase().indexOf(config.brand.name.toLowerCase()) : -1;
		return {
			question,
			answer,
			citations: cited,
			brandMentioned: mentioned,
			position: null,
			sentiment: null,
			competitors: config.competitors
				.filter((c) => namesAny(answer.toLowerCase(), [c.name, ...c.aliases]))
				.map((c) => c.name),
			excerpt: at >= 0 ? sentenceAround(answer, at) : null,
		};
	}
	const judged = await analyzer.analyze(answer, config, null, question);
	const brand = judged.assessments?.brand;
	const passage =
		brand?.passage ??
		(brand?.firstMention !== undefined ? { start: brand.firstMention, end: brand.firstMention } : null);
	return {
		question,
		answer,
		citations: cited,
		brandMentioned: judged.brandMentioned,
		position: brand?.position ?? null,
		sentiment: brand?.sentiment ?? null,
		competitors: judged.competitorsMentioned,
		excerpt: judged.brandMentioned && passage ? excerptOf(answer, passage) : null,
	};
}

interface Variant {
	id: string | null;
	name: string | null;
	system?: string;
}

async function loadSetup(promptId: string) {
	const [setup] = await db
		.select()
		.from(promptConversations)
		.where(eq(promptConversations.promptId, promptId))
		.limit(1);
	if (!setup) return null;
	const [prompt] = await db.select().from(prompts).where(eq(prompts.id, promptId)).limit(1);
	const [brand] = prompt ? await db.select().from(brands).where(eq(brands.id, prompt.brandId)).limit(1) : [];
	if (!prompt || !brand) return null;
	const [rivals, personas] = await Promise.all([
		db.select().from(competitors).where(eq(competitors.brandId, brand.id)),
		setup.personaIds.length
			? db
					.select()
					.from(labPersonas)
					.where(and(eq(labPersonas.brandId, brand.id), inArray(labPersonas.id, setup.personaIds)))
			: Promise.resolve([]),
	]);
	return { setup, prompt, brand, config: mentionConfigFrom(brand, rivals), personas };
}

export function conversationVariants(
	followUps: readonly string[],
	personas: readonly { id: string; name: string; description: string }[],
): Variant[] {
	const neutral: Variant[] = followUps.length > 0 ? [{ id: null, name: null }] : [];
	return [
		...neutral,
		...personas.slice(0, MAX_PERSONAS_PER_PROMPT).map((persona) => ({
			id: persona.id,
			name: persona.name,
			system: personaInstruction(persona.description),
		})),
	];
}

async function runOne(
	ctx: NonNullable<Awaited<ReturnType<typeof loadSetup>>>,
	variant: Variant,
	target: ModelConfig,
	locale: AiLocale | undefined,
	deps: ConversationDeps,
): Promise<void> {
	const provider = (deps.providerFor ?? getProvider)(target.provider);
	const turns = [ctx.prompt.value, ...ctx.setup.followUps.slice(0, MAX_FOLLOW_UPS)];
	const base = {
		promptId: ctx.prompt.id,
		brandId: ctx.brand.id,
		personaId: variant.id,
		personaName: variant.name,
		model: target.model,
		provider: target.provider,
		webSearchEnabled: target.webSearch,
		createdAt: deps.now ?? new Date(),
	};
	try {
		if (!provider.converse) throw new Error(`${target.provider} holds no conversation`);
		const result = await provider.converse(
			target.model,
			{ system: variant.system, turns },
			{ webSearch: target.webSearch, version: target.version, locale },
		);
		const judged = await Promise.all(
			result.turns.map((turn, i) => judgeTurn(turns[i] ?? "", turn.text, turn.citations, ctx.config, deps.analyzer)),
		);
		await db
			.insert(conversationRuns)
			.values({ ...base, version: result.modelVersion ?? target.version ?? target.provider, turns: judged });
		await db.insert(usageEvents).values({
			organizationId: ctx.brand.organizationId,
			brandId: ctx.brand.id,
			promptId: ctx.prompt.id,
			eventType: "conversation_run",
			provider: target.provider,
			model: target.model,
			webSearchEnabled: target.webSearch,
			units: turns.length,
		});
	} catch (error) {
		const message = (error instanceof Error ? error.message : String(error)).slice(0, ERROR_CHARS);
		await db
			.insert(conversationRuns)
			.values({ ...base, version: target.version ?? target.provider, turns: [], error: message });
	}
}

/**
 * Called after a tracking cycle. Runs nothing when the question has no persona or follow-up, was
 * replayed less than a day ago, or the month's Lab allowance can't cover every turn.
 */
export async function runPromptConversations(
	promptId: string,
	configs: readonly ModelConfig[],
	locale: AiLocale | undefined,
	deps: ConversationDeps = {},
): Promise<{ conversations: number; unsupported: string[] }> {
	const ctx = await loadSetup(promptId);
	const now = deps.now ?? new Date();
	if (!ctx) return { conversations: 0, unsupported: [] };
	const variants = conversationVariants(ctx.setup.followUps, ctx.personas);
	const due =
		!ctx.setup.lastRunAt || now.getTime() - ctx.setup.lastRunAt.getTime() >= CONVERSATION_INTERVAL_HOURS * HOUR_MS;
	// A grounded target is a premium slot sold as one web-searched answer a day, not a conversation's worth.
	const { supported } = conversationTargets(
		configs.filter((config) => !config.webSearch),
		deps.providerFor,
	);
	const unsupported = [...new Set(configs.map((config) => config.model))].filter(
		(model) => !supported.some((target) => target.model === model),
	);
	if (variants.length === 0 || !due || supported.length === 0) return { conversations: 0, unsupported };
	const turns = 1 + Math.min(ctx.setup.followUps.length, MAX_FOLLOW_UPS);
	const calls = variants.length * supported.length * turns;
	if (!(await reserveLabCalls(ctx.brand.organizationId, ctx.brand.id, calls, now))) {
		return { conversations: 0, unsupported };
	}
	await db.update(promptConversations).set({ lastRunAt: now }).where(eq(promptConversations.promptId, promptId));
	const jobs = variants.flatMap((variant) => supported.map((target) => runOne(ctx, variant, target, locale, deps)));
	await Promise.all(jobs);
	return { conversations: jobs.length, unsupported };
}

// ── Settings and results ──────────────────────────────────────────────────

export async function listPersonas(brandId: string) {
	return db.select().from(labPersonas).where(eq(labPersonas.brandId, brandId)).orderBy(labPersonas.createdAt);
}

export async function savePersona(brandId: string, input: { id?: string; name: string; description: string }) {
	const values = { name: input.name.trim(), description: input.description.trim() };
	if (input.id) {
		await db
			.update(labPersonas)
			.set(values)
			.where(and(eq(labPersonas.brandId, brandId), eq(labPersonas.id, input.id)));
		return input.id;
	}
	const [row] = await db
		.insert(labPersonas)
		.values({ brandId, ...values })
		.returning({ id: labPersonas.id });
	return row?.id ?? null;
}

export async function deletePersona(brandId: string, id: string): Promise<void> {
	await db.delete(labPersonas).where(and(eq(labPersonas.brandId, brandId), eq(labPersonas.id, id)));
}

export async function savePromptConversation(
	brandId: string,
	input: { promptId: string; personaIds: string[]; followUps: string[] },
): Promise<void> {
	const [prompt] = await db
		.select({ id: prompts.id })
		.from(prompts)
		.where(and(eq(prompts.id, input.promptId), eq(prompts.brandId, brandId)))
		.limit(1);
	if (!prompt) throw new Error("Prompt not found");
	const owned = input.personaIds.length
		? await db
				.select({ id: labPersonas.id })
				.from(labPersonas)
				.where(and(eq(labPersonas.brandId, brandId), inArray(labPersonas.id, input.personaIds)))
		: [];
	const values = {
		personaIds: owned.map((row) => row.id).slice(0, MAX_PERSONAS_PER_PROMPT),
		followUps: input.followUps
			.map((text) => text.trim())
			.filter(Boolean)
			.slice(0, MAX_FOLLOW_UPS),
	};
	if (values.personaIds.length === 0 && values.followUps.length === 0) {
		await db.delete(promptConversations).where(eq(promptConversations.promptId, input.promptId));
		return;
	}
	await db
		.insert(promptConversations)
		.values({ promptId: input.promptId, brandId, ...values })
		.onConflictDoUpdate({ target: promptConversations.promptId, set: values });
}

export async function promptConversationSetups(brandId: string) {
	return db.select().from(promptConversations).where(eq(promptConversations.brandId, brandId));
}

export interface TurnSummary {
	turn: number;
	question: string;
	runs: number;
	mentioned: number;
	/** Mean position over the runs that rank the brand; null when none do. */
	averagePosition: number | null;
	excerpt: string | null;
	competitors: string[];
}

export interface PersonaSummary {
	personaId: string | null;
	personaName: string | null;
	models: string[];
	lastRunAt: string;
	errors: number;
	turns: TurnSummary[];
}

/** The latest conversation per persona and model over the last 30 days, summed per turn. */
export function summarizeConversations(runs: readonly (typeof conversationRuns.$inferSelect)[]): PersonaSummary[] {
	const latest = new Map<string, (typeof runs)[number]>();
	[...runs]
		.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
		.forEach((run) => {
			const key = `${run.personaId ?? run.personaName ?? ""}|${run.model}`;
			if (!latest.has(key)) latest.set(key, run);
		});
	const byPersona = new Map<string, (typeof runs)[number][]>();
	[...latest.values()].forEach((run) => {
		const key = run.personaId ?? run.personaName ?? "";
		byPersona.set(key, [...(byPersona.get(key) ?? []), run]);
	});
	return [...byPersona.values()].map((group) => {
		const ok = group.filter((run) => !run.error);
		const turnCount = Math.max(0, ...ok.map((run) => run.turns.length));
		const first = group[0] as (typeof runs)[number];
		return {
			personaId: first.personaId,
			personaName: first.personaName,
			models: group.map((run) => run.model),
			lastRunAt: new Date(Math.max(...group.map((run) => run.createdAt.getTime()))).toISOString(),
			errors: group.length - ok.length,
			turns: Array.from({ length: turnCount }, (_, i) => {
				const turns = ok.flatMap((run) => (run.turns[i] ? [run.turns[i]] : []));
				const positions = turns.flatMap((t) => (t.position ? [t.position] : []));
				return {
					turn: i + 1,
					question: turns[0]?.question ?? "",
					runs: turns.length,
					mentioned: turns.filter((t) => t.brandMentioned).length,
					averagePosition: positions.length ? positions.reduce((a, b) => a + b, 0) / positions.length : null,
					excerpt: turns.find((t) => t.excerpt)?.excerpt ?? null,
					competitors: [...new Set(turns.flatMap((t) => t.competitors))],
				};
			}),
		};
	});
}

export async function conversationResults(brandId: string, promptId: string, now = new Date()) {
	const runs = await db
		.select()
		.from(conversationRuns)
		.where(
			and(
				eq(conversationRuns.brandId, brandId),
				eq(conversationRuns.promptId, promptId),
				gte(conversationRuns.createdAt, new Date(now.getTime() - RESULTS_DAYS * DAY_MS)),
			),
		)
		.orderBy(desc(conversationRuns.createdAt));
	return summarizeConversations(runs);
}

/** Which configured models hold conversations here, and which are read as single questions only. */
export function conversationSupport(): { supported: string[]; unsupported: string[] } {
	try {
		const { supported, unsupported } = conversationTargets(parseScrapeTargets(process.env.SCRAPE_TARGETS));
		return { supported: supported.map((c) => c.model), unsupported };
	} catch {
		return { supported: [], unsupported: [] };
	}
}
