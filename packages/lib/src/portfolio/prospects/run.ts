/**
 * Runs a pitch audit once: the questions (the agency's, or a few the onboarding
 * analysis suggests) on up to four of the plan's engines, each answer judged
 * for who it names, as tracked brands are. Nothing is tracked afterwards.
 */

import { PROSPECT_MAX_COMPETITORS, PROSPECT_MAX_MODELS, PROSPECT_PROMPTS } from "@workspace/config/plans";
import { and, eq, isNull, lt } from "drizzle-orm";
import { db } from "../../db/db";
import { type ProspectAudit, type ProspectCompetitor, prospectAudits, prospectRuns } from "../../db/schema-portfolio";
import { getOrgEntitlements } from "../../entitlements";
import type { AiLocale } from "../../markets";
import type { MentionAnalyzer } from "../../mention-judge/analyze";
import type { MentionConfig } from "../../mentions";
import type { OnboardingSuggestion } from "../../onboarding/analyze";
import type { ModelConfig, Provider } from "../../providers";
import { runLocaleColumns } from "../../providers/localization";
import { extractRun } from "../../text-extraction";
import { summarizeProspect } from "./summary";

/** Past the queue's one-hour expiry: an audit still running then had its worker die. */
const RUNNING_STALE_MS = 4_500_000;
/** An audit no worker picked up within the hour was never queued, or its job was lost. */
const PENDING_STALE_MS = 3_600_000;
/** A conversion takes seconds; one held longer died half-way and is offered again. */
const CONVERTING_STALE_MS = 1_800_000;
const ERROR_CHARS = 300;

export interface ProspectRunDeps {
	analyzer: Pick<MentionAnalyzer, "analyze">;
	scrapeTargets: readonly ModelConfig[];
	getProvider: (provider: string) => Pick<Provider, "run">;
	analyzeBrand: (options: {
		website: string;
		brandName?: string;
		maxPrompts?: number;
		maxCompetitors?: number;
		market?: AiLocale;
	}) => Promise<Pick<OnboardingSuggestion, "competitors" | "suggestedPrompts">>;
	now?: () => Date;
}

/** One engine each, the plan's first ones in the deployment's order, so the audit costs a few answers per question. */
export function pickTargets(targets: readonly ModelConfig[], menu: readonly string[] | null): ModelConfig[] {
	const seen = new Set<string>();
	return targets
		.filter((target) => menu === null || menu.includes(target.model))
		.filter((target) => !seen.has(target.model) && Boolean(seen.add(target.model)))
		.slice(0, PROSPECT_MAX_MODELS);
}

async function claim(prospectId: string, now: Date): Promise<ProspectAudit | null> {
	const [row] = await db
		.update(prospectAudits)
		.set({ status: "running", startedAt: now, error: null })
		.where(
			and(eq(prospectAudits.id, prospectId), eq(prospectAudits.status, "pending"), isNull(prospectAudits.deletedAt)),
		)
		.returning();
	return row ?? null;
}

async function questionsAndRivals(
	prospect: ProspectAudit,
	locale: AiLocale | undefined,
	deps: ProspectRunDeps,
): Promise<{ prompts: string[]; competitors: ProspectCompetitor[] }> {
	const needPrompts = prospect.prompts.length === 0;
	const needCompetitors = prospect.competitors.length === 0;
	if (!needPrompts && !needCompetitors) return { prompts: prospect.prompts, competitors: prospect.competitors };
	const suggestion = await deps.analyzeBrand({
		website: prospect.website,
		brandName: prospect.name,
		maxPrompts: needPrompts ? PROSPECT_PROMPTS : 0,
		maxCompetitors: needCompetitors ? PROSPECT_MAX_COMPETITORS : 0,
		market: locale,
	});
	const own = prospect.name.trim().toLowerCase();
	return {
		prompts: needPrompts
			? suggestion.suggestedPrompts.map((suggested) => suggested.prompt).slice(0, PROSPECT_PROMPTS)
			: prospect.prompts,
		competitors: needCompetitors
			? suggestion.competitors
					.filter((competitor) => competitor.domains.length > 0 && competitor.name.trim().toLowerCase() !== own)
					.slice(0, PROSPECT_MAX_COMPETITORS)
					.map((competitor) => ({ name: competitor.name, domain: competitor.domains[0] }))
			: prospect.competitors,
	};
}

function mentionConfig(prospect: ProspectAudit, competitors: readonly ProspectCompetitor[]): MentionConfig {
	return {
		brand: { name: prospect.name, aliases: [], domains: [prospect.website] },
		competitors: competitors.map((competitor) => ({
			name: competitor.name,
			aliases: [],
			domains: [competitor.domain],
		})),
	};
}

async function askOne(
	prospect: ProspectAudit,
	prompt: string,
	target: ModelConfig,
	config: MentionConfig,
	locale: AiLocale | undefined,
	deps: ProspectRunDeps,
): Promise<void> {
	const result = await deps.getProvider(target.provider).run(target.model, prompt, {
		webSearch: target.webSearch,
		version: target.version,
		locale,
	});
	const { textContent, citations } = extractRun(result.rawOutput, target.provider);
	const judged = await deps.analyzer.analyze(textContent ?? "", config, null, prompt);
	await db.insert(prospectRuns).values({
		prospectId: prospect.id,
		prompt,
		model: target.model,
		provider: target.provider,
		version: result.modelVersion ?? target.version ?? target.provider,
		webSearchEnabled: target.webSearch,
		rawOutput: result.rawOutput ?? {},
		webQueries: result.webQueries,
		textContent: textContent ?? "",
		brandMentioned: judged.brandMentioned,
		competitorsMentioned: judged.competitorsMentioned,
		citedDomains: [...new Set(citations.map((citation) => citation.domain))],
		...runLocaleColumns(locale, result.localization),
	});
}

/** Failed gives the month's slot back. */
export async function markProspectFailed(prospectId: string, error: unknown): Promise<void> {
	const message = (error instanceof Error ? error.message : String(error)).slice(0, ERROR_CHARS);
	await db.update(prospectAudits).set({ status: "failed", error: message }).where(eq(prospectAudits.id, prospectId));
}

export async function runProspectAudit(
	prospectId: string,
	deps: ProspectRunDeps,
): Promise<"completed" | "failed" | "skipped"> {
	const now = deps.now?.() ?? new Date();
	const prospect = await claim(prospectId, now);
	if (!prospect) return "skipped";
	try {
		const entitlements = await getOrgEntitlements(prospect.organizationId);
		const targets = pickTargets(deps.scrapeTargets, entitlements.platformMenu);
		if (targets.length === 0) throw new Error("No AI engine is available for this plan");
		const locale =
			prospect.country && prospect.language ? { country: prospect.country, language: prospect.language } : undefined;
		const { prompts, competitors } = await questionsAndRivals(prospect, locale, deps);
		if (prompts.length === 0) throw new Error("No question to ask");
		const config = mentionConfig(prospect, competitors);
		const outcomes = await Promise.allSettled(
			prompts.flatMap((prompt) => targets.map((target) => askOne(prospect, prompt, target, config, locale, deps))),
		);
		const rejected = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
		if (rejected.length === outcomes.length) throw rejected[0]?.reason ?? new Error("Every answer failed");
		const runs = await db
			.select({
				prompt: prospectRuns.prompt,
				model: prospectRuns.model,
				brandMentioned: prospectRuns.brandMentioned,
				competitorsMentioned: prospectRuns.competitorsMentioned,
				citedDomains: prospectRuns.citedDomains,
			})
			.from(prospectRuns)
			.where(eq(prospectRuns.prospectId, prospect.id));
		await db
			.update(prospectAudits)
			.set({
				status: "completed",
				prompts,
				competitors,
				models: targets.map((target) => target.model),
				summary: summarizeProspect({ name: prospect.name, competitors }, runs),
				completedAt: deps.now?.() ?? new Date(),
			})
			.where(eq(prospectAudits.id, prospect.id));
		return "completed";
	} catch (error) {
		await markProspectFailed(prospect.id, error);
		return "failed";
	}
}

const before = (now: Date, ms: number) => new Date(now.getTime() - ms);

/**
 * Audits a lost job or a dead worker left behind: failed, so their slot comes
 * back, and a conversion that died half-way offered again.
 */
export async function failStaleProspects(now = new Date()): Promise<number> {
	const [running, pending] = await Promise.all([
		db
			.update(prospectAudits)
			.set({ status: "failed", error: "The analysis stopped before finishing" })
			.where(and(eq(prospectAudits.status, "running"), lt(prospectAudits.startedAt, before(now, RUNNING_STALE_MS))))
			.returning({ id: prospectAudits.id }),
		db
			.update(prospectAudits)
			.set({ status: "failed", error: "The analysis never started" })
			.where(and(eq(prospectAudits.status, "pending"), lt(prospectAudits.createdAt, before(now, PENDING_STALE_MS))))
			.returning({ id: prospectAudits.id }),
		db
			.update(prospectAudits)
			.set({ status: "completed" })
			.where(
				and(eq(prospectAudits.status, "converting"), lt(prospectAudits.updatedAt, before(now, CONVERTING_STALE_MS))),
			),
	]);
	return running.length + pending.length;
}
