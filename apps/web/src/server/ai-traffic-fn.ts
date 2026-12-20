/**
 * The "AI traffic" page: what the collection gathered (crawlers, AI visits,
 * conversions, GA4) and its setup. The collection key is shown once, when made.
 */

import { createServerFn } from "@tanstack/react-start";
import { tl } from "@workspace/i18n";
import {
	type AiTrafficLive,
	collectSettings,
	fetchRobots,
	ga4LinkRefusal,
	listAlerts,
	liveView,
	normalizeGa4Property,
	type Recommendation,
	type RobotsReport,
	recommendations,
	revokeCollectKey,
	robotsFindings,
	rotateCollectKey,
	setAlertWebhook,
	setGa4Property,
	syncGa4,
	WebhookUrlError,
} from "@workspace/lib/ai-bots";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { googleServiceAccount } from "@workspace/lib/search-engines/sync";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { AI_TRAFFIC_WINDOWS, DEFAULT_AI_TRAFFIC_DAYS } from "@/lib/ai-traffic-windows";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";

const brandInput = z.object({ brandId: z.string() });
const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;
const KEY_ROTATION_GAP_MS = 10_000;
const MAX_PROPERTY_INPUT = 100;
const PAUSED_UNTIL_VERIFIED = new Set(["unverified", "domain-mismatch"]);
const MAX_WEBHOOK_URL = 500;
const ROBOTS_PATHS = 30;

export interface AiTrafficSetup {
	/** Keys and GA4 are for org admins; other members see the setup read-only. */
	canManage: boolean;
	keyHint: string | null;
	keyCreatedAt: string | null;
	siteId: string;
	lastEventAt: string | null;
	/** Only an org admin gets the full address; other members see its host. */
	webhookUrl: string | null;
	ga4: {
		serviceAccount: string | null;
		property: string | null;
		status: string | null;
		error: string | null;
		checkedAt: string | null;
	};
}

export interface AiTrafficAlert {
	id: string;
	kind: string;
	subject: string;
	severity: string;
	details: Record<string, string | number | string[]>;
	firstSeenAt: string;
	lastSeenAt: string;
	resolvedAt: string | null;
}

export interface AiTrafficView {
	setup: AiTrafficSetup;
	live: AiTrafficLive;
	alerts: AiTrafficAlert[];
	robots: RobotsReport;
	recommendations: Recommendation[];
}

async function brandWebsite(brandId: string): Promise<string> {
	const [brand] = await db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1);
	return brand?.website ?? "";
}

/** robots.txt against the pages crawlers actually ask for, and what to do about what they met. */
async function advice(brandId: string, live: AiTrafficLive) {
	const paths = [
		"/",
		...live.topPages.map((page) => page.path),
		...live.errorPages.map((page) => page.path),
		...live.freshness.neverRead.map((page) => page.path),
	].slice(0, ROBOTS_PATHS);
	const robots = robotsFindings(await fetchRobots(await brandWebsite(brandId)), paths);
	return {
		robots,
		recommendations: recommendations({
			crawlers: live.crawlers,
			robots,
			errorPages: live.errorPages,
			redirectPages: live.redirectPages,
			stalePages: live.freshness.pages.filter((page) => page.stale),
			neverRead: live.freshness.neverRead,
		}),
	};
}

/** Capture URLs (Zapier, Make, n8n) are their own secret: anyone holding one can post alerts into it. */
function maskedWebhook(url: string | null): string | null {
	if (!url) return null;
	try {
		return `${new URL(url).origin}/…`;
	} catch {
		return "…";
	}
}

export const getAiTrafficFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			brandId: z.string(),
			days: z
				.number()
				.refine((n) => (AI_TRAFFIC_WINDOWS as readonly number[]).includes(n))
				.default(DEFAULT_AI_TRAFFIC_DAYS),
		}),
	)
	.handler(async ({ data }): Promise<AiTrafficView> => {
		const session = await requireBrandSession(data.brandId);
		const [settings, live, canManage, alerts] = await Promise.all([
			collectSettings(data.brandId),
			liveView(data.brandId, { days: data.days }),
			canManageBrand(session.user.id, data.brandId),
			listAlerts(data.brandId),
		]);
		const { robots, recommendations: todo } = await advice(data.brandId, live);
		return {
			setup: {
				canManage,
				keyHint: settings.keyHint,
				keyCreatedAt: iso(settings.keyCreatedAt),
				siteId: settings.siteId,
				lastEventAt: iso(settings.lastEventAt),
				webhookUrl: canManage ? settings.webhookUrl : maskedWebhook(settings.webhookUrl),
				ga4: {
					serviceAccount: googleServiceAccount()?.clientEmail ?? null,
					property: settings.ga4Property,
					status: settings.ga4Status,
					error: settings.ga4Error,
					checkedAt: iso(settings.ga4CheckedAt),
				},
			},
			// Figures read before the site was verified stay stored but are not shown.
			live: PAUSED_UNTIL_VERIFIED.has(settings.ga4Error ?? "") ? { ...live, ga4: [] } : live,
			alerts: alerts.map((alert) => ({
				id: alert.id,
				kind: alert.kind,
				subject: alert.subject,
				severity: alert.severity,
				details: alert.details,
				firstSeenAt: alert.firstSeenAt.toISOString(),
				lastSeenAt: alert.lastSeenAt.toISOString(),
				resolvedAt: iso(alert.resolvedAt),
			})),
			robots,
			recommendations: todo,
		};
	});

export const rotateCollectKeyFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`collect-key:${data.brandId}`, KEY_ROTATION_GAP_MS);
		return rotateCollectKey(data.brandId);
	});

export const revokeCollectKeyFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await revokeCollectKey(data.brandId);
		return { ok: true };
	});

export const connectGa4Fn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), property: z.string().max(MAX_PROPERTY_INPUT) }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		const account = googleServiceAccount();
		if (!account) {
			throw new Error(
				tl(
					"La connexion Google n’est pas configurée sur ce serveur.",
					"The Google connection is not set up on this server.",
				),
			);
		}
		const property = normalizeGa4Property(data.property);
		if (!property) {
			throw new Error(
				tl(
					"Saisissez l’ID numérique de la propriété GA4 (Administration → Paramètres de la propriété), par exemple 123456789.",
					"Enter the GA4 property’s numeric ID (Admin → Property settings), for example 123456789.",
				),
			);
		}
		takeManualSlot(`ga4:${data.brandId}`);
		const refusal = await ga4LinkRefusal(data.brandId, property, account);
		if (refusal) return { ok: false as const, code: refusal };
		await setGa4Property(data.brandId, property);
		return syncGa4(data.brandId, account);
	});

export const syncGa4Fn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`ga4:${data.brandId}`);
		return syncGa4(data.brandId, googleServiceAccount());
	});

export const disconnectGa4Fn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await setGa4Property(data.brandId, null);
		return { ok: true };
	});

/** Sets the alert webhook and returns its new signing secret, shown once. */
export const setAlertWebhookFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), url: z.string().trim().max(MAX_WEBHOOK_URL).nullable() }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		await collectSettings(data.brandId);
		try {
			return await setAlertWebhook(data.brandId, data.url || null);
		} catch (error) {
			if (error instanceof WebhookUrlError) {
				throw new Error(
					tl(
						"Indiquez une adresse https:// publique, par exemple https://exemple.com/hooks/mentazia.",
						"Enter a public https:// address, for example https://example.com/hooks/mentazia.",
					),
				);
			}
			throw error;
		}
	});
