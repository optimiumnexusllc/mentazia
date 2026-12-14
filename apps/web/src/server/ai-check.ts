/**
 * The public "do AI assistants recommend you?" check. Every run costs real
 * engine calls, so it is rate-limited per visitor and capped per day across the
 * whole deployment; each run is kept as a lead.
 */

import { type ModelConfig, parseScrapeTargets } from "@workspace/config/scrape-targets";
import { getLocale, tl } from "@workspace/i18n";
import { type AiCheckInput, type AiCheckResult, pickTargets, runAiCheck } from "@workspace/lib/ai-check";
import { db } from "@workspace/lib/db/db";
import { auditLeads } from "@workspace/lib/db/schema";
import { getProvider } from "@workspace/lib/providers";
import { gradeFor } from "@workspace/lib/site-audit";
import { addressGroup } from "./client-address";
import {
	DAY_MS,
	emailLimitKey,
	HOUR_MS,
	hasRoom,
	type Limit,
	limitFromEnv,
	takeSlot,
	takeSlots,
} from "./public-limits";
import { VisitorError } from "./visitor-error";

const DEFAULT_DAILY_LIMIT = 200;
const PER_VISITOR_PER_HOUR = 5;

function dailyLimit(): number {
	return limitFromEnv("AI_CHECK_DAILY_LIMIT", DEFAULT_DAILY_LIMIT);
}

function configured(providerId: string): boolean {
	try {
		return getProvider(providerId).isConfigured();
	} catch {
		return false;
	}
}

export function aiCheckAvailable(): boolean {
	return dailyLimit() > 0 && pickTargets(parseScrapeTargets(process.env.SCRAPE_TARGETS), configured).length > 0;
}

const busyToday = () =>
	new VisitorError(
		tl(
			"Le test en direct est très demandé aujourd’hui. Réessayez demain, ou lancez l’audit technique gratuit en attendant.",
			"The live check is in high demand today. Try again tomorrow, or run the free technical audit meanwhile.",
		),
		VisitorError.UNAVAILABLE,
	);

/** The deployment-wide budget is checked before the visitor's own allowance, which is not spent when nobody can be served. */
async function takeCheckSlots(clientKey: string, email: string, daily: Limit): Promise<void> {
	if (!(await hasRoom(daily))) throw busyToday();
	const own = await takeSlots([
		{ key: `ai-check:ip:${addressGroup(clientKey)}`, max: PER_VISITOR_PER_HOUR, windowMs: HOUR_MS },
		{ key: `ai-check:email:${emailLimitKey(email)}`, max: PER_VISITOR_PER_HOUR, windowMs: HOUR_MS },
	]);
	if (!own) {
		throw new VisitorError(
			tl(
				"Vous avez atteint la limite de tests gratuits pour cette heure. Réessayez plus tard ou créez un compte.",
				"You’ve reached the free check limit for this hour. Try again later or create an account.",
			),
			VisitorError.TOO_MANY,
		);
	}
	if (!(await takeSlot(daily))) throw busyToday();
}

export interface PublicAiCheckDeps {
	targets?: ModelConfig[];
	run?: (input: AiCheckInput, targets: ModelConfig[]) => Promise<AiCheckResult>;
	dailyLimit?: number;
}

export async function runPublicAiCheck(
	input: { brandName: string; website: string; need: string; email: string; clientKey: string },
	deps: PublicAiCheckDeps = {},
): Promise<AiCheckResult> {
	const email = input.email.trim().toLowerCase();
	const targets = deps.targets ?? pickTargets(parseScrapeTargets(process.env.SCRAPE_TARGETS), configured);
	if (targets.length === 0) throw busyToday();
	await takeCheckSlots(input.clientKey, email, {
		key: "ai-check:all:day",
		max: deps.dailyLimit ?? dailyLimit(),
		windowMs: DAY_MS,
	});
	const run = deps.run ?? ((check, chosen) => runAiCheck(check, { targets: chosen, getProvider }));
	let result: AiCheckResult;
	try {
		result = await run(
			{ brandName: input.brandName.trim(), website: input.website.trim(), need: input.need, locale: getLocale() },
			targets,
		);
	} catch {
		throw new VisitorError(
			tl(
				"Les assistants IA n’ont pas répondu à temps. Réessayez dans un instant.",
				"The AI assistants didn’t answer in time. Try again in a moment.",
			),
			VisitorError.UNAVAILABLE,
		);
	}
	// The visitor gets their result even when it cannot be kept as a lead.
	try {
		await db.insert(auditLeads).values({
			kind: "ai-check",
			email,
			url: input.website.trim() || input.brandName.trim(),
			score: result.score,
			grade: gradeFor(result.score),
			locale: getLocale(),
			result,
		});
	} catch (error) {
		console.error("[ai-check] lead not saved", error);
	}
	return result;
}
