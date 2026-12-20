/**
 * Server functions for the agency portfolio, pitch audits and webhooks. Exports
 * server functions and types only: plain functions live in ./portfolio-core.ts.
 */

import { createServerFn } from "@tanstack/react-start";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { PROSPECT_MAX_COMPETITORS, PROSPECT_PROMPTS } from "@workspace/config/plans";
import { isOrgAdminRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import { whiteLabelAllowed } from "@workspace/lib/client-report/branding";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import type { ProspectSummary } from "@workspace/lib/db/schema-portfolio";
import { loadPortfolio, organizationAccess, type Portfolio } from "@workspace/lib/portfolio";
import {
	DEFAULT_SHARE_DAYS,
	deleteProspect,
	getProspect,
	listItem,
	listProspects,
	MAX_SHARE_DAYS,
	type ProspectAnswer,
	ProspectError,
	type ProspectErrorCode,
	type ProspectListItem,
	type ProspectQuota,
	prospectAnswers,
	prospectQuota,
	revokeProspectShare,
	shareProspect,
} from "@workspace/lib/portfolio/prospects";
import {
	createEndpoint,
	type DeliveryLogEntry,
	deleteEndpoint,
	type EndpointSummary,
	getEndpoint,
	listEndpoints,
	listWebhookDeliveries,
	redeliver,
	rotateEndpointSecret,
	sendTestEvent,
	updateEndpoint,
	WEBHOOK_EVENT_TYPES,
	type WebhookErrorCode,
	WebhookSetupError,
} from "@workspace/lib/portfolio/webhooks";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireAuthSession, requireOrganization } from "@/lib/auth/helpers";
import { MAX_PUBLIC_TOKEN_LENGTH } from "@/lib/share-periods";
import {
	BrandCreationDisabledError,
	convertProspectToBrand,
	type PitchResult,
	ProspectConvertedError,
	ProspectQueueError,
	readPitchReport,
	startProspectAudit,
} from "@/server/portfolio-core";

const orgInput = z.object({ organizationId: z.string().min(1) });
const MAX_URL = 2_048;
const MAX_LABEL = 80;
const MAX_PROMPT = 300;
const MAX_IDS = 100;
const MAX_NAME = 100;
const MAX_COUNTRY = 3;
// Trailing slashes: "https://app.example//" loses both, "https://app.example" is left alone.
const TRAILING_SLASHES = /\/+$/;

function appUrl(): string {
	return getEnv("APP_URL", DEFAULT_APP_URL).replace(TRAILING_SLASHES, "");
}

const PROSPECT_MESSAGES: Record<ProspectErrorCode, () => string> = {
	quota: () =>
		tl("Le quota d’audits de prospection de ce mois est atteint.", "This month's pitch audit allowance is used up."),
	website: () => tl("Adresse du site invalide.", "Invalid website address."),
	name: () => tl("Le nom est obligatoire (100 caractères au plus).", "The name is required (100 characters at most)."),
	competitors: () =>
		tl(
			"Cinq concurrents au plus, chacun avec un nom et un domaine.",
			"Five competitors at most, each with a name and a domain.",
		),
	prompts: () => tl("Dix questions au plus, de 300 caractères chacune.", "Ten questions at most, 300 characters each."),
	"not-found": () => tl("Audit introuvable.", "Audit not found."),
	"not-ready": () => tl("L’audit n’est pas encore terminé.", "The audit hasn't finished yet."),
};

const WEBHOOK_MESSAGES: Record<WebhookErrorCode, () => string> = {
	url: () =>
		tl("L’adresse doit commencer par https:// (port 443).", "The address must start with https:// (port 443)."),
	address: () =>
		tl(
			"Cette adresse ne mène pas à un serveur public joignable.",
			"This address doesn't lead to a reachable public server.",
		),
	events: () => tl("Choisissez au moins un événement.", "Choose at least one event."),
	brands: () => tl("Une des marques choisies n’existe pas.", "One of the chosen brands doesn't exist."),
	limit: () => tl("Dix webhooks au plus par organisation.", "Ten webhooks at most per organization."),
	"not-found": () => tl("Webhook introuvable.", "Webhook not found."),
};

async function friendly<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof ProspectError) throw new Error(PROSPECT_MESSAGES[error.code]());
		if (error instanceof WebhookSetupError) throw new Error(WEBHOOK_MESSAGES[error.code]());
		if (error instanceof ProspectConvertedError) {
			throw new Error(tl("Ce prospect est déjà devenu une marque.", "This prospect is already a brand."));
		}
		if (error instanceof BrandCreationDisabledError) {
			throw new Error(
				tl("Cette installation ne permet pas d’ajouter des marques.", "This deployment doesn't allow adding brands."),
			);
		}
		if (error instanceof ProspectQueueError) {
			throw new Error(
				tl(
					"L’audit n’a pas pu démarrer ; il n’est pas décompté. Réessayez dans un instant.",
					"The audit couldn't start and wasn't counted. Try again in a moment.",
				),
			);
		}
		throw error;
	}
}

async function staff(organizationId: string) {
	const session = await requireAuthSession();
	const org = await requireOrganization(session.user.id, organizationId);
	return { session, org, admin: isOrgAdminRole(org.role) };
}

async function admin(organizationId: string) {
	const context = await staff(organizationId);
	if (!context.admin) {
		throw new Error(
			tl("Seuls les administrateurs de l’organisation peuvent faire cela.", "Only organization admins can do this."),
		);
	}
	return context;
}

// ── Portfolio ──────────────────────────────────────────────────────────────

/** Clients see the portfolio of the brands opened to them; the agency's team sees every brand. */
export const getPortfolioFn = createServerFn({ method: "GET" })
	.validator(orgInput)
	.handler(async ({ data }): Promise<Portfolio> => {
		const session = await requireAuthSession();
		const access = await organizationAccess(session.user.id, data.organizationId);
		if (!access) throw new Error("Forbidden: No access to this organization");
		return loadPortfolio(data.organizationId, access.brandIds);
	});

// ── Pitch audits ───────────────────────────────────────────────────────────

export interface ProspectsView {
	prospects: ProspectListItem[];
	quota: ProspectQuota;
	canDelete: boolean;
	/** A public pitch link reaches outside Mentazia: org admins only. */
	canShare: boolean;
}

export const getProspectsFn = createServerFn({ method: "GET" })
	.validator(orgInput)
	.handler(async ({ data }): Promise<ProspectsView> => {
		const { org, admin: isAdmin } = await staff(data.organizationId);
		const [prospects, quota] = await Promise.all([listProspects(org.id), prospectQuota(org.id)]);
		return { prospects, quota, canDelete: isAdmin, canShare: isAdmin };
	});

export const createProspectFn = createServerFn({ method: "POST" })
	.validator(
		orgInput.extend({
			name: z.string().trim().min(1).max(MAX_NAME),
			website: z.string().trim().min(1).max(MAX_URL),
			country: z.string().trim().max(MAX_COUNTRY).nullable(),
			competitors: z
				.array(z.object({ name: z.string().max(MAX_NAME), domain: z.string().max(MAX_URL) }))
				.max(PROSPECT_MAX_COMPETITORS),
			prompts: z.array(z.string().max(MAX_PROMPT)).max(PROSPECT_PROMPTS),
		}),
	)
	.handler(async ({ data }): Promise<ProspectListItem> => {
		const { session, org } = await staff(data.organizationId);
		const row = await friendly(() => startProspectAudit(org.id, data, session.user.id));
		return listItem(row);
	});

export interface ProspectDetail extends ProspectListItem {
	competitors: { name: string; domain: string }[];
	prompts: string[];
	models: string[];
	summary: ProspectSummary | null;
	answerList: ProspectAnswer[];
	shareUrlHint: string | null;
}

const prospectInput = orgInput.extend({ prospectId: z.string().uuid() });

export const getProspectFn = createServerFn({ method: "GET" })
	.validator(prospectInput)
	.handler(async ({ data }): Promise<ProspectDetail> => {
		const { org } = await staff(data.organizationId);
		const row = await friendly(() => getProspect(org.id, data.prospectId));
		return {
			...listItem(row),
			competitors: row.competitors,
			prompts: row.prompts,
			models: row.models,
			summary: row.summary,
			answerList: await prospectAnswers(row.id),
			shareUrlHint: row.shareTokenHint,
		};
	});

export const shareProspectFn = createServerFn({ method: "POST" })
	.validator(prospectInput.extend({ days: z.number().int().min(1).max(MAX_SHARE_DAYS).default(DEFAULT_SHARE_DAYS) }))
	.handler(async ({ data }): Promise<{ url: string; expiresAt: string }> => {
		const { org } = await admin(data.organizationId);
		const { token, expiresAt } = await friendly(() => shareProspect(org.id, data.prospectId, data.days));
		return { url: `${appUrl()}/pitch/${encodeURIComponent(token)}`, expiresAt };
	});

export const revokeProspectShareFn = createServerFn({ method: "POST" })
	.validator(prospectInput)
	.handler(async ({ data }): Promise<{ ok: true }> => {
		const { org } = await admin(data.organizationId);
		await friendly(() => revokeProspectShare(org.id, data.prospectId));
		return { ok: true };
	});

export const deleteProspectFn = createServerFn({ method: "POST" })
	.validator(prospectInput)
	.handler(async ({ data }): Promise<{ ok: true }> => {
		const { org } = await admin(data.organizationId);
		await friendly(() => deleteProspect(org.id, data.prospectId));
		return { ok: true };
	});

export const convertProspectFn = createServerFn({ method: "POST" })
	.validator(prospectInput)
	.handler(async ({ data }): Promise<{ brandId: string; brandSlug: string | null; copiedRuns: number }> => {
		const { org } = await staff(data.organizationId);
		const result = await friendly(() => convertProspectToBrand(org.id, data.prospectId));
		const [brand] = await db.select({ slug: brands.slug }).from(brands).where(eq(brands.id, result.brandId)).limit(1);
		return { ...result, brandSlug: brand?.slug ?? null };
	});

/** Public: the token is the only key. */
export const getPitchReportFn = createServerFn({ method: "GET" })
	.validator(z.object({ token: z.string().max(MAX_PUBLIC_TOKEN_LENGTH) }))
	.handler(async ({ data }): Promise<PitchResult> => readPitchReport(data.token));

// ── Webhooks ───────────────────────────────────────────────────────────────

export interface WebhooksView {
	allowed: boolean;
	canManage: boolean;
	events: readonly string[];
	endpoints: EndpointSummary[];
	deliveries: DeliveryLogEntry[];
	brands: { id: string; name: string }[];
}

export const getWebhooksFn = createServerFn({ method: "GET" })
	.validator(orgInput)
	.handler(async ({ data }): Promise<WebhooksView> => {
		const { org, admin: isAdmin } = await staff(data.organizationId);
		const [allowed, endpoints, deliveries, orgBrands] = await Promise.all([
			whiteLabelAllowed(org.id),
			listEndpoints(org.id),
			listWebhookDeliveries(org.id),
			db.select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.organizationId, org.id)),
		]);
		return {
			allowed,
			canManage: isAdmin,
			events: WEBHOOK_EVENT_TYPES,
			endpoints,
			deliveries,
			brands: orgBrands.sort((a, b) => a.name.localeCompare(b.name)),
		};
	});

async function requireWebhooksAllowed(organizationId: string): Promise<void> {
	if (!(await whiteLabelAllowed(organizationId))) {
		throw new Error(
			tl(
				"Les webhooks sont inclus dans les offres Pro, Business et Agency.",
				"Webhooks are included in the Pro, Business and Agency plans.",
			),
		);
	}
}

const endpointFields = {
	label: z.string().trim().max(MAX_LABEL),
	url: z.string().trim().min(1).max(MAX_URL),
	events: z.array(z.string()).min(1).max(WEBHOOK_EVENT_TYPES.length),
	brandIds: z.array(z.string().min(1)).max(MAX_IDS),
};

export const createWebhookFn = createServerFn({ method: "POST" })
	.validator(orgInput.extend(endpointFields))
	.handler(async ({ data }): Promise<{ endpoint: EndpointSummary; secret: string }> => {
		const { session, org } = await admin(data.organizationId);
		await requireWebhooksAllowed(org.id);
		return friendly(() => createEndpoint(org.id, data, session.user.id));
	});

const endpointInput = orgInput.extend({ endpointId: z.string().uuid() });

export const updateWebhookFn = createServerFn({ method: "POST" })
	.validator(
		endpointInput.extend({
			label: endpointFields.label.optional(),
			url: endpointFields.url.optional(),
			events: endpointFields.events.optional(),
			brandIds: endpointFields.brandIds.optional(),
			enabled: z.boolean().optional(),
		}),
	)
	.handler(async ({ data }): Promise<EndpointSummary> => {
		const { org } = await admin(data.organizationId);
		await requireWebhooksAllowed(org.id);
		const { organizationId: _, endpointId, ...change } = data;
		return friendly(() => updateEndpoint(org.id, endpointId, change));
	});

export const rotateWebhookSecretFn = createServerFn({ method: "POST" })
	.validator(endpointInput)
	.handler(async ({ data }): Promise<{ secret: string }> => {
		const { org } = await admin(data.organizationId);
		return friendly(() => rotateEndpointSecret(org.id, data.endpointId));
	});

export const deleteWebhookFn = createServerFn({ method: "POST" })
	.validator(endpointInput)
	.handler(async ({ data }): Promise<{ ok: true }> => {
		const { org } = await admin(data.organizationId);
		await friendly(() => deleteEndpoint(org.id, data.endpointId));
		return { ok: true };
	});

export const testWebhookFn = createServerFn({ method: "POST" })
	.validator(endpointInput)
	.handler(async ({ data }): Promise<{ ok: boolean; status: number | null; error: string | null }> => {
		const { org } = await admin(data.organizationId);
		await requireWebhooksAllowed(org.id);
		const endpoint = await friendly(() => getEndpoint(org.id, data.endpointId));
		const { ok, status, error } = await sendTestEvent(endpoint);
		return { ok, status, error };
	});

export const redeliverWebhookFn = createServerFn({ method: "POST" })
	.validator(orgInput.extend({ deliveryId: z.string().uuid() }))
	.handler(async ({ data }): Promise<{ ok: true }> => {
		const { org } = await admin(data.organizationId);
		await friendly(() => redeliver(org.id, data.deliveryId));
		return { ok: true };
	});

// ── Looker Studio ──────────────────────────────────────────────────────────

export interface LookerStudioView {
	apiUrl: string;
	/** Null until the operator publishes the connector and sets LOOKER_STUDIO_CONNECTOR_ID. */
	connectorUrl: string | null;
	canCreateKeys: boolean;
}

export const getLookerStudioFn = createServerFn({ method: "GET" })
	.validator(orgInput)
	.handler(async ({ data }): Promise<LookerStudioView> => {
		const { admin: isAdmin } = await staff(data.organizationId);
		const connectorId = getEnv("LOOKER_STUDIO_CONNECTOR_ID", "").trim();
		return {
			apiUrl: `${appUrl()}/api/v1`,
			connectorUrl: connectorId
				? `https://lookerstudio.google.com/datasources/create?connectorId=${encodeURIComponent(connectorId)}`
				: null,
			canCreateKeys: isAdmin,
		};
	});
