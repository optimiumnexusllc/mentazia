/**
 * The lab: what to watch on the dashboard (forecasts, anomalies, changes), the
 * citation lab, personas and conversations, communities, and alert settings.
 */

import { createServerFn } from "@tanstack/react-start";
import { tl } from "@workspace/i18n";
import { listDrafts } from "@workspace/lib/content";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { getBrandOrganizationId, getOrgEntitlements } from "@workspace/lib/entitlements";
import type { LabResult } from "@workspace/lib/lab";
import {
	AlertChannelError,
	addChannel,
	alertSettings,
	brandPromptsForLab,
	buildWatchReport,
	CONVERSATION_INTERVAL_HOURS,
	cancelLabTest,
	conversationResults,
	conversationSupport,
	createLabTest,
	DEFAULT_DROP_POINTS,
	deleteChannel,
	deleteLabTest,
	deletePersona,
	deleteRule,
	describeWatchItem,
	draftAsPage,
	FORECAST_COVERAGE,
	getLabTest,
	HORIZON_DAYS,
	LAB_SIMULATION_QUEUE,
	LabInputError,
	LabQuotaError,
	labAllowance,
	labMonthlyLimit,
	labTargets,
	latestCommunities,
	listLabTests,
	listPersonas,
	livePage,
	MAX_FOLLOW_UPS,
	MAX_PERSONAS_PER_PROMPT,
	MAX_QUESTIONS,
	MAX_TRIALS,
	promptConversationSetups,
	savePersona,
	savePromptConversation,
	saveRule,
	sendTestAlert,
	syncCommunities,
} from "@workspace/lib/lab";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { getBoss } from "@/lib/boss-client";
import { takeManualSlot } from "@/lib/manual-slot";

const brandInput = z.object({ brandId: z.string() });
const MINUTE = 60_000;
const HISTORY_SHOWN_DAYS = 60;
const LIMITS = { title: 200, url: 2000, text: 60_000, question: 300, persona: 600, name: 80, label: 80 } as const;
const GAPS = { test: 20_000, communities: 10 * MINUTE, alertTest: 10_000 } as const;

async function organizationOf(brandId: string): Promise<string> {
	const [row] = await db
		.select({ organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!row) throw new Error(tl("Marque introuvable.", "Brand not found."));
	return row.organizationId;
}

// ── À surveiller ───────────────────────────────────────────────────────────

export const getWatchFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const report = await buildWatchReport(data.brandId);
		const trim = (forecast: typeof report.visibility) =>
			forecast
				? {
						history: forecast.history.slice(-HISTORY_SHOWN_DAYS),
						points: forecast.points,
						change: forecast.change,
						level: forecast.fit.level,
						params: { alpha: forecast.fit.alpha, beta: forecast.fit.beta, phi: forecast.fit.phi },
					}
				: null;
		return {
			generatedAt: report.generatedAt,
			horizonDays: HORIZON_DAYS,
			coverage: FORECAST_COVERAGE,
			visibility: trim(report.visibility),
			shareOfVoice: trim(report.shareOfVoice),
			items: report.items.map((item) => ({
				kind: item.kind,
				key: item.key,
				direction: item.direction,
				severity: item.severity,
				...describeWatchItem(item),
			})),
		};
	});

// ── Citation lab ───────────────────────────────────────────────────────────

export const getLabOverviewFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const [allowance, prompts, drafts, tests] = await Promise.all([
			labAllowance(await organizationOf(data.brandId)),
			brandPromptsForLab(data.brandId),
			listDrafts(data.brandId),
			listLabTests(data.brandId),
		]);
		return {
			allowance,
			models: labTargets().map((target) => target.model),
			limits: { questions: MAX_QUESTIONS, trials: MAX_TRIALS },
			prompts,
			drafts: drafts.map((draft) => ({ id: draft.id, title: draft.title })),
			tests: tests.map((test) => ({
				...test,
				createdAt: test.createdAt.toISOString(),
				finishedAt: test.finishedAt?.toISOString() ?? null,
			})),
		};
	});

const pageSchema = z.object({
	title: z.string().max(LIMITS.title),
	url: z.string().max(LIMITS.url).nullable(),
	text: z.string().max(LIMITS.text),
});

function labError(error: unknown): never {
	if (error instanceof LabQuotaError) {
		throw new Error(
			tl(
				`Ce test demande ${error.needed} appels ; il en reste ${Math.max(0, error.limit - error.used)} ce mois-ci sur ${error.limit}.`,
				`This test needs ${error.needed} calls; ${Math.max(0, error.limit - error.used)} of ${error.limit} are left this month.`,
			),
		);
	}
	if (error instanceof LabInputError) {
		const messages: Record<string, string> = {
			"no-models": tl(
				"Aucun modèle interrogeable par API n’est configuré pour le laboratoire.",
				"No API model is configured for the lab.",
			),
			"empty-page": tl("Collez le texte de la page à tester.", "Paste the text of the page to test."),
			"no-questions": tl("Choisissez au moins une question.", "Choose at least one question."),
			"not-own-site": tl(
				"La version actuelle doit être une page de votre propre site.",
				"The current version must be a page on your own site.",
			),
		};
		throw new Error(messages[error.message] ?? tl("Test impossible.", "The test could not be created."));
	}
	throw error;
}

export const createLabTestFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			page: pageSchema,
			baseline: pageSchema.nullable(),
			draftId: z.string().uuid().nullable(),
			questions: z
				.array(z.object({ text: z.string().max(LIMITS.question), promptId: z.string().uuid().nullable() }))
				.max(MAX_QUESTIONS),
			trials: z.number().int().min(1).max(MAX_TRIALS),
		}),
	)
	.handler(async ({ data }) => {
		const session = await requireBrandWrite(data.brandId);
		takeManualSlot(`lab-test:${data.brandId}`, GAPS.test);
		const page = data.draftId ? ((await draftAsPage(data.brandId, data.draftId)) ?? data.page) : data.page;
		const id = await createLabTest(data.brandId, session.user.id, { ...data, page }).catch(labError);
		try {
			const boss = await getBoss();
			await boss.send(LAB_SIMULATION_QUEUE, { testId: id });
		} catch (error) {
			await cancelLabTest(data.brandId, id);
			throw error;
		}
		return { id };
	});

export const loadLivePageFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), url: z.string().url().max(LIMITS.url) }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`lab-live:${data.brandId}`, GAPS.alertTest);
		const page = await livePage(data.brandId, data.url).catch(labError);
		if (!page) throw new Error(tl("Page injoignable.", "The page could not be reached."));
		return page;
	});

export const getLabTestFn = createServerFn({ method: "GET" })
	.validator(z.object({ brandId: z.string(), id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const test = await getLabTest(data.brandId, data.id);
		if (!test) throw new Error(tl("Test introuvable.", "Test not found."));
		return {
			...test,
			result: test.result as LabResult | null,
			createdAt: test.createdAt.toISOString(),
			finishedAt: test.finishedAt?.toISOString() ?? null,
		};
	});

export const deleteLabTestFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		await deleteLabTest(data.brandId, data.id);
		return { ok: true };
	});

// ── Personas and conversations ────────────────────────────────────────────

export const getConversationsOverviewFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const [personas, prompts, setups] = await Promise.all([
			listPersonas(data.brandId),
			brandPromptsForLab(data.brandId),
			promptConversationSetups(data.brandId),
		]);
		return {
			personas: personas.map((p) => ({ id: p.id, name: p.name, description: p.description })),
			prompts,
			setups: setups.map((s) => ({
				promptId: s.promptId,
				personaIds: s.personaIds,
				followUps: s.followUps,
				lastRunAt: s.lastRunAt?.toISOString() ?? null,
			})),
			support: conversationSupport(),
			limits: {
				personas: MAX_PERSONAS_PER_PROMPT,
				followUps: MAX_FOLLOW_UPS,
				intervalHours: CONVERSATION_INTERVAL_HOURS,
			},
		};
	});

export const savePersonaFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			id: z.string().uuid().optional(),
			name: z.string().trim().min(1).max(LIMITS.name),
			description: z.string().trim().min(1).max(LIMITS.persona),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		return { id: await savePersona(data.brandId, data) };
	});

export const deletePersonaFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		await deletePersona(data.brandId, data.id);
		return { ok: true };
	});

export const savePromptConversationFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			promptId: z.string().uuid(),
			personaIds: z.array(z.string().uuid()).max(MAX_PERSONAS_PER_PROMPT),
			followUps: z.array(z.string().max(LIMITS.question)).max(MAX_FOLLOW_UPS),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		const wantsConversations = data.personaIds.length > 0 || data.followUps.some((text) => text.trim());
		if (
			wantsConversations &&
			labMonthlyLimit(await getOrgEntitlements(await getBrandOrganizationId(data.brandId))) === 0
		) {
			throw new Error(
				tl(
					"Les profils et les relances utilisent l’allocation du Lab, que votre offre n’inclut pas.",
					"Personas and follow-ups use the Lab allowance, which your plan doesn't include.",
				),
			);
		}
		await savePromptConversation(data.brandId, data);
		return { ok: true };
	});

export const getConversationResultsFn = createServerFn({ method: "GET" })
	.validator(z.object({ brandId: z.string(), promptId: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		return conversationResults(data.brandId, data.promptId);
	});

// ── Communities ────────────────────────────────────────────────────────────

export const getCommunitiesFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		return latestCommunities(data.brandId);
	});

export const refreshCommunitiesFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`communities:${data.brandId}`, GAPS.communities);
		return syncCommunities(data.brandId);
	});

// ── Alerts (organization admins) ──────────────────────────────────────────

export const getAlertsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		const canManage = await canManageBrand(session.user.id, data.brandId);
		if (!canManage) return { canManage, settings: null, defaultDropPoints: DEFAULT_DROP_POINTS };
		const settings = await alertSettings(data.brandId);
		return { canManage, settings, defaultDropPoints: DEFAULT_DROP_POINTS };
	});

function channelError(error: unknown): never {
	if (error instanceof AlertChannelError) {
		const messages: Record<AlertChannelError["code"], string> = {
			email: tl("Saisissez de 1 à 10 adresses e-mail valides.", "Enter 1 to 10 valid e-mail addresses."),
			"slack-url": tl(
				"L’adresse doit être un webhook entrant Slack (https://hooks.slack.com/services/…).",
				"The address must be a Slack incoming webhook (https://hooks.slack.com/services/…).",
			),
			"teams-url": tl(
				"L’adresse doit être celle d’un workflow Teams (Power Automate) en https.",
				"The address must be a Teams (Power Automate) workflow URL over https.",
			),
			"webhook-url": tl("L’adresse du webhook doit être en https.", "The webhook address must use https."),
			secret: tl("Ce webhook n’a pas de clé de signature.", "This webhook has no signing key."),
		};
		throw new Error(messages[error.code]);
	}
	throw error;
}

export const addAlertChannelFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			kind: z.enum(["email", "slack", "teams", "webhook"]),
			label: z.string().max(LIMITS.label),
			target: z.string().max(LIMITS.url),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		try {
			return await addChannel(data.brandId, data);
		} catch (error) {
			channelError(error);
		}
	});

export const deleteAlertChannelFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await deleteChannel(data.brandId, data.id);
		return { ok: true };
	});

/** A month: past that, a rule is as good as off. */
const MAX_INTERVAL_HOURS = 720;
const MAX_THRESHOLD_POINTS = 100;
const MAX_RULE_CHANNELS = 20;

export const saveAlertRuleFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			id: z.string().uuid().optional(),
			kind: z.enum(["visibility-drop", "competitor-ahead", "accuracy-error", "new-source", "anomaly"]),
			threshold: z.number().min(1).max(MAX_THRESHOLD_POINTS).nullable(),
			channelIds: z.array(z.string().uuid()).max(MAX_RULE_CHANNELS),
			minIntervalHours: z.number().int().min(1).max(MAX_INTERVAL_HOURS),
			enabled: z.boolean(),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		return { id: await saveRule(data.brandId, data) };
	});

export const deleteAlertRuleFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await deleteRule(data.brandId, data.id);
		return { ok: true };
	});

export const testAlertChannelFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`alert-test:${data.id}`, GAPS.alertTest);
		const { sendEmail } = await import("@workspace/deployment/email");
		const canEmail = Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
		return sendTestAlert(data.brandId, data.id, { sendEmail: canEmail ? sendEmail : undefined });
	});
