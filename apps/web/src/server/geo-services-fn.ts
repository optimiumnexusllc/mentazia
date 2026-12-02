/**
 * Server functions of the GEO services: the public quote form, the customer's
 * space in a brand, and the team's console (administrators only).
 */

import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { getLocale, tl } from "@workspace/i18n";
import { DELIVERABLE_STATUSES, REQUEST_STATUSES } from "@workspace/lib/geo-services/workflow";
import { z } from "zod";
import { isAdmin, requireAuthSession, requireBrandSession } from "@/lib/auth/helpers";
import {
	type Actor,
	brandMissions,
	brandSuggestions,
	clientComment,
	clientMoveDeliverable,
	createAppRequest,
	createSiteRequest,
	listMissions,
	missionCounts,
	ServiceError,
	teamAddDeliverables,
	teamComment,
	teamEditDeliverable,
	teamMission,
	teamMissionSuggestions,
	teamMoveDeliverable,
	teamUpdateMission,
} from "@/server/geo-services";
import { takePublicAuditSlot } from "@/server/site-audit";

function locale(): "fr" | "en" {
	return getLocale() === "en" ? "en" : "fr";
}

const MESSAGES: Record<string, () => string> = {
	offer: () => tl("Cette offre n’existe pas.", "This offer does not exist."),
	brand: () => tl("Marque introuvable.", "Brand not found."),
	"not-found": () => tl("Introuvable ou accès refusé.", "Not found or access denied."),
	transition: () =>
		tl(
			"Ce changement n’est plus possible : la page a peut-être changé entre-temps. Rechargez-la.",
			"This change is no longer possible: the page may have changed meanwhile. Reload it.",
		),
	"comment-required": () => tl("Expliquez ce qu’il faut modifier.", "Explain what needs to change."),
	"draft-required": () =>
		tl(
			"Ajoutez le texte à faire valider avant de l’envoyer au client.",
			"Add the text to approve before sending it to the customer.",
		),
	"url-required": () =>
		tl("Indiquez l’adresse de la page publiée (https://…).", "Enter the published page’s address (https://…)."),
	locked: () =>
		tl(
			"Ce texte a été validé par le client : renvoyez-le en rédaction pour le modifier.",
			"The customer approved this text: send it back to writing to change it.",
		),
	kind: () => tl("Type de livrable inconnu.", "Unknown deliverable type."),
	"rate-limit": () =>
		tl("Trop de demandes. Réessayez demain ou écrivez-nous.", "Too many requests. Try again tomorrow or email us."),
};

/**
 * Turns known errors into a message for the person. Anything else (a database
 * or network failure) is logged here and shown as a generic message, so no
 * query, table name or stack ever reaches the browser.
 */
async function run<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof ServiceError) throw new Error((MESSAGES[error.message] ?? MESSAGES["not-found"])());
		console.error("[geo-services]", error);
		throw new Error(
			tl(
				"Une erreur est survenue. Réessayez dans un instant ; si elle persiste, écrivez-nous.",
				"Something went wrong. Try again in a moment; if it persists, email us.",
			),
		);
	}
}

function actorOf(session: { user: { id: string; name?: string | null; email: string } }): Actor {
	return { id: session.user.id, name: session.user.name || session.user.email, email: session.user.email };
}

async function requireTeam(): Promise<Actor> {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return actorOf(session);
}

function clientKey(): string {
	const headers = getRequestHeaders();
	const forwarded = headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for")?.split(",")[0];
	return forwarded?.trim() || headers.get("x-real-ip") || "unknown";
}

const text = (max: number) => z.string().max(max).default("");
const interests = z.array(z.string().max(40)).max(12).default([]);

// ── Public site ────────────────────────────────────────────────────────────

export const requestServicesQuoteFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			offer: z.string().max(40),
			contactName: z.string().trim().min(2).max(120),
			contactEmail: z.string().trim().email().max(254),
			contactPhone: text(40),
			company: z.string().trim().min(2).max(160),
			website: text(300),
			country: text(80),
			interests,
			message: text(3000),
			/** Hidden field: people leave it empty, bots fill it. */
			hp: text(200),
		}),
	)
	.handler(async ({ data }) => {
		const { hp, ...input } = data;
		if (hp) return { ok: true };
		if (
			!takePublicAuditSlot(`svc-ip:${clientKey()}`) ||
			!takePublicAuditSlot(`svc-email:${input.contactEmail.toLowerCase()}`)
		) {
			throw new Error(MESSAGES["rate-limit"]());
		}
		await run(() => createSiteRequest({ ...input, locale: locale() }));
		return { ok: true };
	});

// ── Customer ───────────────────────────────────────────────────────────────

export const getBrandServicesFn = createServerFn({ method: "GET" })
	.validator(z.object({ brandId: z.string() }))
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		return run(() => brandMissions(data.brandId));
	});

export const getBrandServiceSuggestionsFn = createServerFn({ method: "GET" })
	.validator(z.object({ brandId: z.string() }))
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		return run(() => brandSuggestions(data.brandId, locale()));
	});

export const requestBrandServicesFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			offer: z.string().max(40),
			interests,
			message: text(3000),
			contactPhone: text(40),
		}),
	)
	.handler(async ({ data }) => {
		const session = await requireBrandSession(data.brandId);
		return run(() => createAppRequest(actorOf(session), data.brandId, { ...data, locale: locale() }));
	});

export const answerDeliverableFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			deliverableId: z.string().uuid(),
			to: z.enum(["approved", "changes_requested"]),
			comment: text(3000),
		}),
	)
	.handler(async ({ data }) => {
		const session = await requireAuthSession();
		await run(() => clientMoveDeliverable(actorOf(session), data.deliverableId, data.to, data.comment));
		return { ok: true };
	});

export const commentServicesFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			requestId: z.string().uuid(),
			deliverableId: z.string().uuid().nullable().default(null),
			body: z.string().trim().min(1).max(3000),
			/** Which space the message is written from; "team" needs an administrator. */
			as: z.enum(["client", "team"]).default("client"),
		}),
	)
	.handler(async ({ data }) => {
		const session = await requireAuthSession();
		const actor = actorOf(session);
		if (data.as === "team" && !isAdmin(session)) throw new Error("Unauthorized: Admin access required");
		await run(() =>
			data.as === "team"
				? teamComment(actor, data.requestId, data.deliverableId, data.body)
				: clientComment(actor, data.requestId, data.deliverableId, data.body),
		);
		return { ok: true };
	});

// ── Team ───────────────────────────────────────────────────────────────────

export const listServiceMissionsFn = createServerFn({ method: "GET" })
	.validator(z.object({ status: z.enum(REQUEST_STATUSES).nullable().default(null) }))
	.handler(async ({ data }) => {
		await requireTeam();
		const [missions, counts] = await run(() => Promise.all([listMissions(data.status), missionCounts()]));
		return { missions, counts };
	});

export const getServiceMissionFn = createServerFn({ method: "GET" })
	.validator(z.object({ id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireTeam();
		return run(() => teamMission(data.id));
	});

export const getServiceMissionSuggestionsFn = createServerFn({ method: "GET" })
	.validator(z.object({ id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireTeam();
		return run(() => teamMissionSuggestions(data.id, "fr"));
	});

export const updateServiceMissionFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			id: z.string().uuid(),
			status: z.enum(REQUEST_STATUSES).optional(),
			offer: z.string().max(40).optional(),
			quoteAmount: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
			quoteCurrency: z.enum(["usd", "eur", "xof", "xaf"]).nullable().optional(),
			internalNotes: z.string().max(10_000).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const actor = await requireTeam();
		const { id, ...patch } = data;
		await run(() => teamUpdateMission(actor, id, patch));
		return { ok: true };
	});

const dueAt = z
	.string()
	.datetime({ offset: true })
	.nullable()
	.default(null)
	.transform((value) => (value ? new Date(value) : null));

export const addServiceDeliverablesFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			requestId: z.string().uuid(),
			items: z
				.array(
					z.object({
						kind: z.string().max(40),
						title: z.string().trim().min(2).max(200),
						target: text(500),
						brief: text(5000),
						dueAt,
						origin: z.enum(["suggested", "manual"]).default("manual"),
					}),
				)
				.min(1)
				.max(50),
		}),
	)
	.handler(async ({ data }) => {
		const actor = await requireTeam();
		return { added: await run(() => teamAddDeliverables(actor, data.requestId, data.items)) };
	});

export const editServiceDeliverableFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			id: z.string().uuid(),
			kind: z.string().max(40).optional(),
			title: z.string().max(200).optional(),
			target: z.string().max(500).optional(),
			brief: z.string().max(5000).optional(),
			draft: z.string().max(100_000).optional(),
			dueAt: dueAt.optional(),
		}),
	)
	.handler(async ({ data }) => {
		await requireTeam();
		const { id, ...patch } = data;
		await run(() => teamEditDeliverable(id, patch));
		return { ok: true };
	});

export const moveServiceDeliverableFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			id: z.string().uuid(),
			to: z.enum(DELIVERABLE_STATUSES),
			publishedUrl: z.string().max(2000).optional(),
			comment: z.string().max(3000).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const actor = await requireTeam();
		await run(() => teamMoveDeliverable(actor, data.id, data.to, data));
		return { ok: true };
	});
