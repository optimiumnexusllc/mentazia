/**
 * The public "do AI assistants recommend you?" check. Every run costs real
 * engine calls, so it is rate-limited per visitor and capped per day across the
 * whole deployment; each run is kept as a lead.
 */

import { parseScrapeTargets } from "@workspace/config/scrape-targets";
import { getLocale, tl } from "@workspace/i18n";
import { type AiCheckResult, pickTargets, runAiCheck } from "@workspace/lib/ai-check";
import { db } from "@workspace/lib/db/db";
import { auditLeads } from "@workspace/lib/db/schema";
import { getProvider } from "@workspace/lib/providers";
import { gradeFor } from "@workspace/lib/site-audit";
import { takePublicAuditSlot } from "@/server/site-audit";

const DEFAULT_DAILY_LIMIT = 200;
let day = "";
let usedToday = 0;

/** Takes one of today's checks; false once the deployment-wide budget is spent. */
export function takeDailyCheck(now = new Date(), limit = dailyLimit()): boolean {
	const today = now.toISOString().slice(0, 10);
	if (today !== day) {
		day = today;
		usedToday = 0;
	}
	if (usedToday >= limit) return false;
	usedToday += 1;
	return true;
}

function dailyLimit(): number {
	const value = Number(process.env.AI_CHECK_DAILY_LIMIT);
	return Number.isFinite(value) && value >= 0 ? value : DEFAULT_DAILY_LIMIT;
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

export async function runPublicAiCheck(input: {
	brandName: string;
	website: string;
	need: string;
	email: string;
	clientKey: string;
}): Promise<AiCheckResult> {
	const email = input.email.trim().toLowerCase();
	if (!takePublicAuditSlot(`ai-ip:${input.clientKey}`) || !takePublicAuditSlot(`ai-email:${email}`)) {
		throw new Error(
			tl(
				"Vous avez atteint la limite de tests gratuits pour cette heure. Réessayez plus tard ou créez un compte.",
				"You’ve reached the free check limit for this hour. Try again later or create an account.",
			),
		);
	}
	const targets = pickTargets(parseScrapeTargets(process.env.SCRAPE_TARGETS), configured);
	if (targets.length === 0 || !takeDailyCheck()) {
		throw new Error(
			tl(
				"Le test en direct est très demandé aujourd’hui. Réessayez demain, ou lancez l’audit technique gratuit en attendant.",
				"The live check is in high demand today. Try again tomorrow, or run the free technical audit meanwhile.",
			),
		);
	}
	let result: AiCheckResult;
	try {
		result = await runAiCheck(
			{ brandName: input.brandName.trim(), website: input.website.trim(), need: input.need, locale: getLocale() },
			{ targets, getProvider },
		);
	} catch {
		throw new Error(
			tl(
				"Les assistants IA n’ont pas répondu à temps. Réessayez dans un instant.",
				"The AI assistants didn’t answer in time. Try again in a moment.",
			),
		);
	}
	await db.insert(auditLeads).values({
		kind: "ai-check",
		email,
		url: input.website.trim() || input.brandName.trim(),
		score: result.score,
		grade: gradeFor(result.score),
		locale: getLocale(),
		result,
	});
	return result;
}
