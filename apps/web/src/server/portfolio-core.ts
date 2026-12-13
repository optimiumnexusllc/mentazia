/**
 * Server-only half of the agency portfolio: turning a pitch audit into a
 * tracked brand, and the public pitch report. Kept out of portfolio-fn.ts so
 * the browser graph never pulls in the database code.
 */

import { getModelMeta } from "@workspace/config/models";
import { FixedWindowLimiter, hashAccessToken } from "@workspace/lib/agency";
import { slugify } from "@workspace/lib/app-urls";
import { db } from "@workspace/lib/db/db";
import { promptRuns, prompts } from "@workspace/lib/db/schema";
import { prospectAudits, prospectRuns } from "@workspace/lib/db/schema-portfolio";
import { findUnusedBrandId } from "@workspace/lib/db/unique-names";
import { assertCanCreateBrand } from "@workspace/lib/entitlements";
import { getProspect, ProspectError, resolveProspectShare } from "@workspace/lib/portfolio/prospects";
import { and, eq, isNull } from "drizzle-orm";
import { getBoss } from "@/lib/boss-client";
import { createBrand } from "@/server/onboarding-core";
import { type SharedBranding, sharedBranding } from "@/server/sharing";

/** The worker's derive-runs queue: it extracts, judges and rolls up the copied answers like any other. */
const DERIVE_RUNS_QUEUE = "derive-runs";
const DERIVE_CHUNK = 50;
const DERIVE_PRIORITY_RECENT = 1;
const MINUTE_MS = 60_000;
const PITCH_VIEWS_PER_MINUTE = 60;

const pitchLimiter = new FixedWindowLimiter(PITCH_VIEWS_PER_MINUTE, MINUTE_MS);

export class ProspectConvertedError extends Error {}

/**
 * Creates the brand with the audit's questions and competitors, then copies
 * the audit's answers into its history at the dates they were read, so the
 * client's first chart starts at the pitch rather than at signature.
 */
export async function convertProspectToBrand(
	organizationId: string,
	prospectId: string,
): Promise<{ brandId: string; copiedRuns: number }> {
	const prospect = await getProspect(organizationId, prospectId);
	if (prospect.convertedBrandId || prospect.status === "converted") throw new ProspectConvertedError();
	if (prospect.status !== "completed") throw new ProspectError("not-ready");
	await assertCanCreateBrand(organizationId);

	const brandId = await findUnusedBrandId(slugify(prospect.name, "brand"));
	await createBrand({
		id: brandId,
		name: prospect.name,
		website: prospect.website,
		organizationId,
		competitors: prospect.competitors.map((competitor) => ({
			name: competitor.name,
			domains: [competitor.domain],
			aliases: [],
		})),
		prompts: prospect.prompts.map((value) => ({ value, tags: [], enabled: true })),
		...(prospect.country && prospect.language ? { aiCountry: prospect.country, aiLanguage: prospect.language } : {}),
	});

	const [created, answers] = await Promise.all([
		db.select({ id: prompts.id, value: prompts.value }).from(prompts).where(eq(prompts.brandId, brandId)),
		db.select().from(prospectRuns).where(eq(prospectRuns.prospectId, prospect.id)),
	]);
	const promptIds = new Map(created.map((row) => [row.value.trim().toLowerCase(), row.id]));
	const rows = answers.flatMap((answer) => {
		const promptId = promptIds.get(answer.prompt.trim().toLowerCase());
		if (!promptId) return [];
		return [
			{
				promptId,
				brandId,
				model: answer.model,
				provider: answer.provider,
				version: answer.version,
				webSearchEnabled: answer.webSearchEnabled,
				rawOutput: answer.rawOutput,
				webQueries: answer.webQueries,
				aiCountry: answer.aiCountry,
				aiLanguage: answer.aiLanguage,
				aiLocalization: answer.aiLocalization,
				createdAt: answer.createdAt,
			},
		];
	});
	const inserted = rows.length > 0 ? await db.insert(promptRuns).values(rows).returning({ id: promptRuns.id }) : [];

	// Claimed last and only once, so a double click creates at most one brand per audit.
	const claimed = await db
		.update(prospectAudits)
		.set({ status: "converted", convertedBrandId: brandId })
		.where(and(eq(prospectAudits.id, prospect.id), isNull(prospectAudits.convertedBrandId)))
		.returning({ id: prospectAudits.id });
	if (claimed.length === 0) throw new ProspectConvertedError();

	if (inserted.length > 0) {
		const boss = await getBoss();
		const ids = inserted.map((row) => row.id);
		const chunks = Array.from({ length: Math.ceil(ids.length / DERIVE_CHUNK) }, (_, i) =>
			ids.slice(i * DERIVE_CHUNK, (i + 1) * DERIVE_CHUNK),
		);
		// The answers are saved either way; the worker's sweep derives any chunk that fails to queue here.
		await Promise.all(
			chunks.map((runIds) =>
				boss.send(DERIVE_RUNS_QUEUE, { brandId, runIds }, { priority: DERIVE_PRIORITY_RECENT }).catch((error) => {
					console.error("[prospects] could not queue the copied answers; the sweep will:", error);
				}),
			),
		);
	}
	return { brandId, copiedRuns: inserted.length };
}

export interface PitchReport {
	name: string;
	website: string;
	country: string | null;
	readAt: string | null;
	expiresAt: string | null;
	answers: number;
	visibility: number | null;
	shareOfVoice: { name: string; share: number; isProspect: boolean }[];
	models: { label: string; answers: number; visibility: number | null }[];
	prompts: { prompt: string; answers: number; mentioned: number; competitors: string[] }[];
	topDomains: { domain: string; citations: number }[];
}

export type PitchResult =
	| { status: "ok"; branding: SharedBranding; report: PitchReport }
	| { status: "not-found" }
	| { status: "rate-limited" };

/** Only the figures: the answers' text stays with the agency. */
export async function readPitchReport(token: string, now = new Date()): Promise<PitchResult> {
	if (!pitchLimiter.take(hashAccessToken(token), now.getTime())) return { status: "rate-limited" };
	const prospect = await resolveProspectShare(token, now);
	if (!prospect?.summary) return { status: "not-found" };
	const summary = prospect.summary;
	// The agency's colors only on plans that include white label; otherwise the report is Mentazia's.
	const branding = await sharedBranding(prospect.organizationId);
	return {
		status: "ok",
		branding,
		report: {
			name: prospect.name,
			website: prospect.website,
			country: prospect.country,
			readAt: prospect.completedAt?.toISOString() ?? null,
			expiresAt: prospect.shareExpiresAt?.toISOString() ?? null,
			answers: summary.answers,
			visibility: summary.visibility,
			shareOfVoice: summary.shareOfVoice.map(({ name, share, isProspect }) => ({ name, share, isProspect })),
			models: summary.models.map((row) => ({
				label: getModelMeta(row.model).label,
				answers: row.answers,
				visibility: row.visibility,
			})),
			prompts: summary.prompts,
			topDomains: summary.topDomains,
		},
	};
}
