/**
 * Server-only half of the agency portfolio: turning a pitch audit into a
 * tracked brand, and the public pitch report. Kept out of portfolio-fn.ts so
 * the browser graph never pulls in the database code.
 */

import { getModelMeta } from "@workspace/config/models";
import { getDeployment } from "@workspace/deployment";
import { FixedWindowLimiter, hashAccessToken } from "@workspace/lib/agency";
import { slugify } from "@workspace/lib/app-urls";
import { db } from "@workspace/lib/db/db";
import { deleteBrands } from "@workspace/lib/db/erasure";
import { promptRuns, prompts } from "@workspace/lib/db/schema";
import { type ProspectAudit, prospectAudits, prospectRuns } from "@workspace/lib/db/schema-portfolio";
import { findUnusedBrandId } from "@workspace/lib/db/unique-names";
import { assertCanCreateBrand, withQuotaLock } from "@workspace/lib/entitlements";
import {
	createProspect,
	getProspect,
	markProspectFailed,
	PROSPECT_AUDIT_QUEUE,
	ProspectError,
	type ProspectInput,
	resolveProspectShare,
} from "@workspace/lib/portfolio/prospects";
import { and, eq, isNull } from "drizzle-orm";
import { getBoss } from "@/lib/boss-client";
import { removePromptJobScheduler } from "@/lib/job-scheduler";
import { BrandConflictError, createBrand } from "@/server/onboarding-core";
import { type SharedBranding, sharedBranding } from "@/server/sharing";

/** The worker's derive-runs queue: it extracts, judges and rolls up the copied answers like any other. */
const DERIVE_RUNS_QUEUE = "derive-runs";
const DERIVE_CHUNK = 50;
const DERIVE_PRIORITY_RECENT = 1;
const MINUTE_MS = 60_000;
const PITCH_VIEWS_PER_MINUTE = 60;

const pitchLimiter = new FixedWindowLimiter(PITCH_VIEWS_PER_MINUTE, MINUTE_MS);

export class ProspectConvertedError extends Error {}

/** This deployment doesn't let anyone add brands, so pitch audits (which become brands) are off too. */
export class BrandCreationDisabledError extends Error {}

/** A job that couldn't be queued: the audit is failed at once, so its slot comes back. */
export class ProspectQueueError extends Error {}

export function assertBrandCreationAllowed(): void {
	if (!getDeployment().features.canCreateBrands) throw new BrandCreationDisabledError();
}

export async function startProspectAudit(
	organizationId: string,
	input: ProspectInput,
	userId: string,
): Promise<ProspectAudit> {
	assertBrandCreationAllowed();
	const row = await createProspect(organizationId, input, userId);
	try {
		const boss = await getBoss();
		await boss.send(PROSPECT_AUDIT_QUEUE, { prospectId: row.id });
	} catch (error) {
		console.error("[prospects] could not queue the audit:", error);
		await markProspectFailed(row.id, "The analysis could not be started");
		throw new ProspectQueueError();
	}
	return row;
}

/** Only one request may hold an audit while it becomes a brand; the others find it taken. */
async function claimForConversion(prospectId: string): Promise<boolean> {
	const claimed = await db
		.update(prospectAudits)
		.set({ status: "converting" })
		.where(
			and(
				eq(prospectAudits.id, prospectId),
				eq(prospectAudits.status, "completed"),
				isNull(prospectAudits.convertedBrandId),
				isNull(prospectAudits.deletedAt),
			),
		)
		.returning({ id: prospectAudits.id });
	return claimed.length > 0;
}

/** The worker may already have run the new brand's prompts, so its schedules stop and its answers go too. */
async function removeNewBrand(brandId: string): Promise<void> {
	const created = await db.select({ id: prompts.id }).from(prompts).where(eq(prompts.brandId, brandId));
	await Promise.all(created.map((prompt) => removePromptJobScheduler(prompt.id)));
	await db.transaction((tx) => deleteBrands(tx, [brandId]));
}

/** The audit is handed back even when the brand can't be removed, so it never stays stuck converting. */
async function releaseConversion(prospectId: string, brandId: string | null): Promise<void> {
	try {
		if (brandId) await removeNewBrand(brandId);
	} finally {
		await db
			.update(prospectAudits)
			.set({ status: "completed" })
			.where(and(eq(prospectAudits.id, prospectId), eq(prospectAudits.status, "converting")));
	}
}

async function copyAnswers(prospect: ProspectAudit, brandId: string): Promise<string[]> {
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
	if (rows.length === 0) return [];
	const inserted = await db.insert(promptRuns).values(rows).returning({ id: promptRuns.id });
	return inserted.map((row) => row.id);
}

/** The answers are saved either way; the worker's sweep derives any chunk that fails to queue here. */
async function queueDerivation(brandId: string, ids: string[]): Promise<void> {
	if (ids.length === 0) return;
	const boss = await getBoss().catch((error) => {
		console.error("[prospects] could not queue the copied answers; the sweep will:", error);
		return null;
	});
	if (!boss) return;
	const chunks = Array.from({ length: Math.ceil(ids.length / DERIVE_CHUNK) }, (_, i) =>
		ids.slice(i * DERIVE_CHUNK, (i + 1) * DERIVE_CHUNK),
	);
	await Promise.all(
		chunks.map((runIds) =>
			boss.send(DERIVE_RUNS_QUEUE, { brandId, runIds }, { priority: DERIVE_PRIORITY_RECENT }).catch((error) => {
				console.error("[prospects] could not queue the copied answers; the sweep will:", error);
			}),
		),
	);
}

/**
 * Creates the brand with the audit's questions and competitors, then copies
 * the audit's answers into its history at the dates they were read, so the
 * client's first chart starts at the pitch rather than at signature.
 */
export async function convertProspectToBrand(
	organizationId: string,
	prospectId: string,
): Promise<{ brandId: string; copiedRuns: number }> {
	assertBrandCreationAllowed();
	const prospect = await getProspect(organizationId, prospectId);
	if (prospect.convertedBrandId || prospect.status === "converted" || prospect.status === "converting") {
		throw new ProspectConvertedError();
	}
	if (prospect.status !== "completed") throw new ProspectError("not-ready");
	await assertCanCreateBrand(organizationId);
	if (!(await claimForConversion(prospect.id))) throw new ProspectConvertedError();

	let brandId: string | null = null;
	let copied: string[];
	try {
		brandId = await findUnusedBrandId(slugify(prospect.name, "brand"));
		const newId = brandId;
		// Checked again under the organization's quota lock, so a conversion and a
		// creation at once can't both take the plan's last brand.
		await withQuotaLock(organizationId, async (tx, afterCommit) => {
			await assertCanCreateBrand(organizationId, tx);
			await createBrand({
				id: newId,
				name: prospect.name,
				website: prospect.website,
				organizationId,
				competitors: prospect.competitors.map((competitor) => ({
					name: competitor.name,
					domains: [competitor.domain],
					aliases: [],
				})),
				prompts: prospect.prompts.map((value) => ({ value, tags: [], enabled: true })),
				...(prospect.country && prospect.language
					? { aiCountry: prospect.country, aiLanguage: prospect.language }
					: {}),
				conn: tx,
				afterCommit,
			});
		});
		copied = await copyAnswers(prospect, brandId);
		await db
			.update(prospectAudits)
			.set({ status: "converted", convertedBrandId: brandId })
			.where(eq(prospectAudits.id, prospect.id));
	} catch (error) {
		// A taken id is someone else's brand, never ours to remove.
		const ours = error instanceof BrandConflictError ? null : brandId;
		await releaseConversion(prospect.id, ours).catch((cleanup) => {
			console.error("[prospects] could not undo a failed conversion:", cleanup);
		});
		throw error;
	}
	await queueDerivation(brandId, copied);
	return { brandId, copiedRuns: copied.length };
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
