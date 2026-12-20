/**
 * GEO services ("Accompagnement GEO"): missions, deliverables and their
 * history. Access rules live here, next to the queries:
 * - a customer sees the missions of organizations they belong to, never the
 *   team's internal notes, and can only approve, ask for changes or comment;
 * - the team (platform administrators) sees and edits everything.
 * E-mails are best effort: a failed send never fails the action.
 */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { deliverableKind, isDeliverableKind, serviceOffer } from "@workspace/config/geo-services";
import { isClientRole } from "@workspace/config/roles";
import { sendEmail } from "@workspace/deployment/email";
import {
	type ClientUpdate,
	type EmailContent,
	newServiceRequestEmail,
	serviceClientUpdateEmail,
	serviceRequestReceivedEmail,
	serviceTeamUpdateEmail,
} from "@workspace/deployment/service-email";
import { brandSegment } from "@workspace/lib/app-urls";
import { db } from "@workspace/lib/db/db";
import {
	brands,
	type GeoServiceDeliverable,
	type GeoServiceEvent,
	type GeoServiceRequest,
	geoServiceDeliverables,
	geoServiceEvents,
	geoServiceRequests,
	member,
	organization,
	user,
} from "@workspace/lib/db/schema";
import { listErrors } from "@workspace/lib/facts";
import {
	canMoveDeliverable,
	canMoveRequest,
	type DeliverableStatus,
	publishedUrlProblem,
	type RequestStatus,
	type SuggestedDeliverable,
	suggestDeliverables,
} from "@workspace/lib/geo-services/workflow";
import { brandAccess } from "@workspace/lib/portfolio/access";
import type { BacklinksSnapshot } from "@workspace/lib/search-engines/backlinks-sync";
import type { CitedSourcesSnapshot } from "@workspace/lib/search-engines/cited-sources";
import { unindexedPages } from "@workspace/lib/search-engines/coverage-sync";
import { latestSnapshot } from "@workspace/lib/search-engines/sync";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { checkCopy } from "@/components/site-audit/check-copy";
import { topCitedDomains } from "@/server/citation-scope";
import { publishedOpportunities } from "@/server/opportunities-core";
import { auditBrandSite } from "@/server/site-audit";

type Locale = "fr" | "en";

export interface Actor {
	id: string;
	name: string;
	email: string;
}

export class ServiceError extends Error {}

function appUrl(): string {
	return getEnv("APP_URL", DEFAULT_APP_URL).replace(/\/+$/, "");
}

/** Sends to each address; whether every one of them went (false when there was none to send to). */
async function deliver(to: string | string[], content: EmailContent): Promise<boolean> {
	const list = (Array.isArray(to) ? to : [to]).filter(Boolean);
	const sent = await Promise.all(
		list.map((address) =>
			sendEmail(address, content).then(
				() => true,
				(error) => {
					console.error("[geo-services] e-mail not sent", error);
					return false;
				},
			),
		),
	);
	return sent.length > 0 && sent.every(Boolean);
}

/** Who hears about new requests and customer answers: GEO_SERVICES_EMAIL, else every administrator. */
async function teamAddresses(): Promise<string[]> {
	const configured = getEnv("GEO_SERVICES_EMAIL", "")
		.split(",")
		.map((address) => address.trim())
		.filter(Boolean);
	if (configured.length > 0) return configured;
	const admins = await db.select({ email: user.email }).from(user).where(eq(user.role, "admin"));
	return admins.map((row) => row.email);
}

function adminMissionUrl(id: string): string {
	return `${appUrl()}/admin/services/${id}`;
}

async function clientMissionUrl(request: GeoServiceRequest): Promise<string> {
	if (!request.organizationId || !request.brandId) return `${appUrl()}/app`;
	const [row] = await db
		.select({ org: organization.slug, slug: brands.slug, id: brands.id })
		.from(brands)
		.innerJoin(organization, eq(organization.id, brands.organizationId))
		.where(eq(brands.id, request.brandId))
		.limit(1);
	if (!row?.org) return `${appUrl()}/app`;
	return `${appUrl()}/app/org/${row.org}/brand/${brandSegment(row)}/geo-services?mission=${request.id}`;
}

async function brandName(brandId: string | null): Promise<string> {
	if (!brandId) return "";
	const [row] = await db.select({ name: brands.name }).from(brands).where(eq(brands.id, brandId)).limit(1);
	return row?.name ?? "";
}

function kindLabels(kinds: readonly string[], locale: Locale): string[] {
	return kinds.map((kind) => deliverableKind(kind)?.label[locale] ?? kind);
}

async function logEvent(event: typeof geoServiceEvents.$inferInsert): Promise<void> {
	await db.insert(geoServiceEvents).values(event);
}

// ── Requests ───────────────────────────────────────────────────────────────

export interface NewRequest {
	offer: string;
	contactName: string;
	contactEmail: string;
	contactPhone: string;
	company: string;
	website: string;
	country: string;
	interests: string[];
	message: string;
	locale: Locale;
}

function cleanInterests(interests: readonly string[]): string[] {
	return [...new Set(interests.filter(isDeliverableKind))];
}

async function notifySiteRequest(
	row: GeoServiceRequest,
	input: NewRequest,
	offer: NonNullable<ReturnType<typeof serviceOffer>>,
	confirmToContact: boolean,
): Promise<boolean> {
	const [, confirmed] = await Promise.all([
		deliver(
			await teamAddresses(),
			newServiceRequestEmail({
				...input,
				offerName: offer.name.fr,
				interests: kindLabels(row.interests, "fr"),
				source: "site",
				url: adminMissionUrl(row.id),
			}),
		),
		deliver(
			confirmToContact ? input.contactEmail : [],
			serviceRequestReceivedEmail({
				name: input.contactName,
				offerName: offer.name[input.locale],
				locale: input.locale,
				url: `${getEnv("PUBLIC_SITE_URL", appUrl()).replace(/\/+$/, "")}${input.locale === "en" ? "/en/ai-check" : "/test-ia"}`,
			}),
		),
	]);
	return confirmed;
}

/**
 * A quote asked on the public site, before any account exists. `confirmToContact`: whether the
 * address typed in the form gets an acknowledgement (the caller caps how many are sent);
 * `confirmed`: whether that acknowledgement actually went.
 */
export async function createSiteRequest(
	input: NewRequest,
	{ confirmToContact = true }: { confirmToContact?: boolean } = {},
): Promise<{ id: string; confirmed: boolean }> {
	const offer = serviceOffer(input.offer);
	if (!offer) throw new ServiceError("offer");
	const [row] = await db
		.insert(geoServiceRequests)
		.values({ ...input, interests: cleanInterests(input.interests), offer: offer.id, source: "site" })
		.returning();
	if (!row) throw new ServiceError("insert");
	// The request is recorded: what follows (history, e-mails) must not make the visitor send it again.
	let confirmed = false;
	try {
		await logEvent({ requestId: row.id, side: "system", kind: "status", body: "new" });
		confirmed = await notifySiteRequest(row, input, offer, confirmToContact);
	} catch (error) {
		console.error("[geo-services] request recorded, notification failed", error);
	}
	return { id: row.id, confirmed };
}

/** A customer asks from a brand in the app; the organization comes from the brand. */
export async function createAppRequest(
	actor: Actor,
	brandId: string,
	input: { offer: string; interests: string[]; message: string; contactPhone: string; locale: Locale },
): Promise<{ id: string }> {
	const offer = serviceOffer(input.offer);
	if (!offer) throw new ServiceError("offer");
	const [brand] = await db
		.select({ id: brands.id, name: brands.name, website: brands.website, organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand?.organizationId) throw new ServiceError("brand");
	const [row] = await db
		.insert(geoServiceRequests)
		.values({
			organizationId: brand.organizationId,
			brandId: brand.id,
			source: "app",
			offer: offer.id,
			contactName: actor.name,
			contactEmail: actor.email,
			contactPhone: input.contactPhone,
			company: brand.name,
			website: brand.website,
			interests: cleanInterests(input.interests),
			message: input.message,
			locale: input.locale,
			createdBy: actor.id,
		})
		.returning();
	if (!row) throw new ServiceError("insert");
	await logEvent({
		requestId: row.id,
		side: "system",
		kind: "status",
		body: "new",
		authorId: actor.id,
		authorName: actor.name,
	});
	await deliver(
		await teamAddresses(),
		newServiceRequestEmail({
			offerName: offer.name.fr,
			company: brand.name,
			contactName: actor.name,
			contactEmail: actor.email,
			contactPhone: input.contactPhone,
			website: brand.website,
			country: "",
			interests: kindLabels(row.interests, "fr"),
			message: input.message,
			source: "app",
			url: adminMissionUrl(row.id),
		}),
	);
	return { id: row.id };
}

// ── Reading ────────────────────────────────────────────────────────────────

export interface DeliverableView {
	id: string;
	kind: string;
	title: string;
	target: string;
	brief: string;
	draft: string;
	publishedUrl: string;
	status: string;
	origin: string;
	dueAt: string | null;
	approvedAt: string | null;
	approvedBy: string | null;
	publishedAt: string | null;
	updatedAt: string;
}

export interface EventView {
	id: string;
	deliverableId: string | null;
	side: string;
	authorName: string;
	kind: string;
	body: string;
	createdAt: string;
}

export interface MissionView {
	id: string;
	organizationId: string | null;
	brandId: string | null;
	brandName: string;
	source: string;
	offer: string;
	status: string;
	contactName: string;
	contactEmail: string;
	contactPhone: string;
	company: string;
	website: string;
	country: string;
	interests: string[];
	message: string;
	locale: string;
	quoteAmount: number | null;
	quoteCurrency: string | null;
	createdAt: string;
	updatedAt: string;
	deliverables: DeliverableView[];
	events: EventView[];
	/** Team only; empty for customers. */
	internalNotes: string;
}

function deliverableView(row: GeoServiceDeliverable): DeliverableView {
	return {
		id: row.id,
		kind: row.kind,
		title: row.title,
		target: row.target,
		brief: row.brief,
		draft: row.draft,
		publishedUrl: row.publishedUrl,
		status: row.status,
		origin: row.origin,
		dueAt: row.dueAt?.toISOString() ?? null,
		approvedAt: row.approvedAt?.toISOString() ?? null,
		approvedBy: row.approvedBy,
		publishedAt: row.publishedAt?.toISOString() ?? null,
		updatedAt: row.updatedAt.toISOString(),
	};
}

function eventView(row: GeoServiceEvent): EventView {
	return {
		id: row.id,
		deliverableId: row.deliverableId,
		side: row.side,
		authorName: row.authorName,
		kind: row.kind,
		body: row.body,
		createdAt: row.createdAt.toISOString(),
	};
}

async function missionView(request: GeoServiceRequest, forTeam: boolean): Promise<MissionView> {
	const [deliverables, events, name] = await Promise.all([
		db
			.select()
			.from(geoServiceDeliverables)
			.where(eq(geoServiceDeliverables.requestId, request.id))
			.orderBy(asc(geoServiceDeliverables.createdAt)),
		db
			.select()
			.from(geoServiceEvents)
			.where(eq(geoServiceEvents.requestId, request.id))
			.orderBy(asc(geoServiceEvents.createdAt)),
		brandName(request.brandId),
	]);
	return {
		id: request.id,
		organizationId: request.organizationId,
		brandId: request.brandId,
		brandName: name,
		source: request.source,
		offer: request.offer,
		status: request.status,
		contactName: request.contactName,
		contactEmail: request.contactEmail,
		contactPhone: request.contactPhone,
		company: request.company,
		website: request.website,
		country: request.country,
		interests: request.interests,
		message: request.message,
		locale: request.locale,
		quoteAmount: request.quoteAmount,
		quoteCurrency: request.quoteCurrency,
		createdAt: request.createdAt.toISOString(),
		updatedAt: request.updatedAt.toISOString(),
		// Cancelled work is the team's business; the customer sees what is planned, ongoing or done.
		deliverables: deliverables.filter((row) => forTeam || row.status !== "cancelled").map(deliverableView),
		events: events.map(eventView),
		internalNotes: forTeam ? request.internalNotes : "",
	};
}

/** A client role reads missions on its brands but never acts on them. */
async function memberOf(userId: string, organizationId: string, brandId: string | null): Promise<boolean> {
	if (brandId) {
		const access = await brandAccess(userId, brandId);
		return access !== null && access.organizationId === organizationId && !access.readOnly;
	}
	const [row] = await db
		.select({ id: member.id, role: member.role })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, organizationId)))
		.limit(1);
	return Boolean(row) && !isClientRole(row?.role);
}

/** The brand's missions, newest first, for a member of its organization (checked by the caller). */
export async function brandMissions(brandId: string): Promise<MissionView[]> {
	const rows = await db
		.select()
		.from(geoServiceRequests)
		.where(eq(geoServiceRequests.brandId, brandId))
		.orderBy(desc(geoServiceRequests.createdAt));
	return Promise.all(rows.map((row) => missionView(row, false)));
}

async function requestFor(actor: Actor, requestId: string): Promise<GeoServiceRequest> {
	const [request] = await db.select().from(geoServiceRequests).where(eq(geoServiceRequests.id, requestId)).limit(1);
	// A missing mission and someone else's are the same error.
	if (!request?.organizationId || !(await memberOf(actor.id, request.organizationId, request.brandId))) {
		throw new ServiceError("not-found");
	}
	return request;
}

// ── Customer actions ───────────────────────────────────────────────────────

export async function clientMoveDeliverable(
	actor: Actor,
	deliverableId: string,
	to: DeliverableStatus,
	comment: string,
): Promise<void> {
	const [deliverable] = await db
		.select()
		.from(geoServiceDeliverables)
		.where(eq(geoServiceDeliverables.id, deliverableId))
		.limit(1);
	if (!deliverable) throw new ServiceError("not-found");
	const request = await requestFor(actor, deliverable.requestId);
	if (!canMoveDeliverable("client", deliverable.status, to)) throw new ServiceError("transition");
	if (to === "changes_requested" && comment.trim() === "") throw new ServiceError("comment-required");

	const now = new Date();
	// Only moves from the status the customer saw, so a double click or a stale page changes nothing.
	const updated = await db
		.update(geoServiceDeliverables)
		.set({
			status: to,
			...(to === "approved" ? { approvedAt: now, approvedBy: `${actor.name} <${actor.email}>` } : {}),
		})
		.where(and(eq(geoServiceDeliverables.id, deliverableId), eq(geoServiceDeliverables.status, deliverable.status)))
		.returning({ id: geoServiceDeliverables.id });
	if (updated.length === 0) throw new ServiceError("transition");

	await logEvent({
		requestId: request.id,
		deliverableId,
		side: "client",
		authorId: actor.id,
		authorName: actor.name,
		kind: "status",
		body: to,
	});
	if (comment.trim()) {
		await logEvent({
			requestId: request.id,
			deliverableId,
			side: "client",
			authorId: actor.id,
			authorName: actor.name,
			kind: "comment",
			body: comment.trim(),
		});
	}
	await deliver(
		await teamAddresses(),
		serviceTeamUpdateEmail({
			action: to === "approved" ? "approved" : "changes_requested",
			title: deliverable.title,
			brandName: await brandName(request.brandId),
			author: actor.name || actor.email,
			detail: comment.trim() || undefined,
			url: adminMissionUrl(request.id),
		}),
	);
}

export async function clientComment(
	actor: Actor,
	requestId: string,
	deliverableId: string | null,
	body: string,
): Promise<void> {
	const request = await requestFor(actor, requestId);
	const title = await commentTitle(request.id, deliverableId);
	await logEvent({
		requestId: request.id,
		deliverableId,
		side: "client",
		authorId: actor.id,
		authorName: actor.name,
		kind: "comment",
		body,
	});
	await deliver(
		await teamAddresses(),
		serviceTeamUpdateEmail({
			action: "comment",
			title,
			brandName: await brandName(request.brandId),
			author: actor.name || actor.email,
			detail: body,
			url: adminMissionUrl(request.id),
		}),
	);
}

async function commentTitle(requestId: string, deliverableId: string | null): Promise<string> {
	if (!deliverableId) return "Accompagnement GEO";
	const [row] = await db
		.select({ title: geoServiceDeliverables.title })
		.from(geoServiceDeliverables)
		.where(and(eq(geoServiceDeliverables.id, deliverableId), eq(geoServiceDeliverables.requestId, requestId)))
		.limit(1);
	if (!row) throw new ServiceError("not-found");
	return row.title;
}

// ── Suggestions ────────────────────────────────────────────────────────────

/** Deliverables proposed from the brand's opportunities, cited sites and site audit. */
export async function brandSuggestions(brandId: string, locale: Locale): Promise<SuggestedDeliverable[]> {
	const [opportunities, cited, audit, unindexed, citedPages, backlinks, accuracyErrors] = await Promise.all([
		publishedOpportunities(brandId).catch(() => null),
		topCitedDomains(brandId).catch(() => ({ domains: [], ownDomains: [] as string[] })),
		auditBrandSite(brandId, false).catch(() => null),
		unindexedPages(brandId).catch(() => []),
		latestSnapshot<CitedSourcesSnapshot>(brandId, "cited-sources").catch(() => null),
		latestSnapshot<BacklinksSnapshot>(brandId, "backlinks").catch(() => null),
		listErrors(brandId).catch(() => []),
	]);
	const sources = citedPages?.data.sources ?? [];
	return suggestDeliverables(
		{
			opportunities: opportunities?.opportunities ?? [],
			citedDomains: cited.domains,
			ownDomains: cited.ownDomains,
			// The audit page's own names, in the reader's language.
			failingChecks: (audit?.checks ?? [])
				.filter((check) => check.status === "fail")
				.map((check) => checkCopy(check).title),
			unindexedPages: unindexed,
			citedPagesWithoutBrand: sources.filter((page) => page.verdict === "absent" && page.competitors.length > 0),
			citedMentionsWithoutLink: sources.filter((page) => page.verdict === "mention"),
			linkGap: backlinks?.data.gap ?? [],
			accuracyErrors,
		},
		locale,
	);
}

// ── Team (administrators) ──────────────────────────────────────────────────

export interface MissionListItem {
	id: string;
	company: string;
	brandName: string;
	contactEmail: string;
	offer: string;
	status: string;
	source: string;
	createdAt: string;
	updatedAt: string;
	deliverables: number;
	published: number;
	awaitingClient: number;
}

export async function listMissions(status: string | null): Promise<MissionListItem[]> {
	const counts = db
		.select({
			requestId: geoServiceDeliverables.requestId,
			total: sql<number>`count(*) filter (where ${geoServiceDeliverables.status} <> 'cancelled')`.as("total"),
			published: sql<number>`count(*) filter (where ${geoServiceDeliverables.status} = 'published')`.as("published"),
			awaiting: sql<number>`count(*) filter (where ${geoServiceDeliverables.status} = 'client_review')`.as("awaiting"),
		})
		.from(geoServiceDeliverables)
		.groupBy(geoServiceDeliverables.requestId)
		.as("counts");
	const rows = await db
		.select({
			request: geoServiceRequests,
			brandName: brands.name,
			total: counts.total,
			published: counts.published,
			awaiting: counts.awaiting,
		})
		.from(geoServiceRequests)
		.leftJoin(brands, eq(brands.id, geoServiceRequests.brandId))
		.leftJoin(counts, eq(counts.requestId, geoServiceRequests.id))
		.where(status ? eq(geoServiceRequests.status, status) : undefined)
		.orderBy(desc(geoServiceRequests.updatedAt))
		.limit(500);
	return rows.map(({ request, ...rest }) => ({
		id: request.id,
		company: request.company,
		brandName: rest.brandName ?? "",
		contactEmail: request.contactEmail,
		offer: request.offer,
		status: request.status,
		source: request.source,
		createdAt: request.createdAt.toISOString(),
		updatedAt: request.updatedAt.toISOString(),
		deliverables: Number(rest.total ?? 0),
		published: Number(rest.published ?? 0),
		awaitingClient: Number(rest.awaiting ?? 0),
	}));
}

export async function missionCounts(): Promise<Record<string, number>> {
	const rows = await db
		.select({ status: geoServiceRequests.status, count: sql<number>`count(*)` })
		.from(geoServiceRequests)
		.groupBy(geoServiceRequests.status);
	return Object.fromEntries(rows.map((row) => [row.status, Number(row.count)]));
}

export async function teamMission(id: string): Promise<MissionView> {
	const [request] = await db.select().from(geoServiceRequests).where(eq(geoServiceRequests.id, id)).limit(1);
	if (!request) throw new ServiceError("not-found");
	return missionView(request, true);
}

export async function teamMissionSuggestions(id: string, locale: Locale): Promise<SuggestedDeliverable[]> {
	const [request] = await db.select().from(geoServiceRequests).where(eq(geoServiceRequests.id, id)).limit(1);
	if (!request?.brandId) return [];
	return brandSuggestions(request.brandId, locale);
}

const CLIENT_STATUS_UPDATES: Partial<Record<RequestStatus, ClientUpdate>> = { proposal: "proposal", active: "active" };

export async function teamUpdateMission(
	actor: Actor,
	id: string,
	patch: {
		status?: RequestStatus;
		offer?: string;
		quoteAmount?: number | null;
		quoteCurrency?: string | null;
		internalNotes?: string;
	},
): Promise<void> {
	const [request] = await db.select().from(geoServiceRequests).where(eq(geoServiceRequests.id, id)).limit(1);
	if (!request) throw new ServiceError("not-found");
	if (patch.status && patch.status !== request.status && !canMoveRequest(request.status, patch.status)) {
		throw new ServiceError("transition");
	}
	if (patch.offer && !serviceOffer(patch.offer)) throw new ServiceError("offer");
	await db
		.update(geoServiceRequests)
		.set({
			...(patch.status ? { status: patch.status } : {}),
			...(patch.offer ? { offer: patch.offer } : {}),
			...(patch.quoteAmount !== undefined ? { quoteAmount: patch.quoteAmount } : {}),
			...(patch.quoteCurrency !== undefined ? { quoteCurrency: patch.quoteCurrency } : {}),
			...(patch.internalNotes !== undefined ? { internalNotes: patch.internalNotes } : {}),
		})
		.where(eq(geoServiceRequests.id, id));
	if (patch.status && patch.status !== request.status) {
		await logEvent({
			requestId: id,
			side: "team",
			authorId: actor.id,
			authorName: actor.name,
			kind: "status",
			body: patch.status,
		});
		const update = CLIENT_STATUS_UPDATES[patch.status];
		if (update) await notifyClient(request, update, "");
	}
}

async function notifyClient(
	request: GeoServiceRequest,
	update: ClientUpdate,
	title: string,
	detail?: string,
): Promise<void> {
	await deliver(
		request.contactEmail,
		serviceClientUpdateEmail({
			update,
			title,
			brandName: (await brandName(request.brandId)) || request.company,
			detail,
			locale: request.locale === "en" ? "en" : "fr",
			url: await clientMissionUrl(request),
		}),
	);
}

export interface DeliverableInput {
	kind: string;
	title: string;
	target: string;
	brief: string;
	dueAt: Date | null;
	origin: "suggested" | "manual";
}

export async function teamAddDeliverables(actor: Actor, requestId: string, items: DeliverableInput[]): Promise<number> {
	const [request] = await db
		.select({ id: geoServiceRequests.id })
		.from(geoServiceRequests)
		.where(eq(geoServiceRequests.id, requestId))
		.limit(1);
	if (!request) throw new ServiceError("not-found");
	const valid = items.filter((item) => isDeliverableKind(item.kind) && item.title.trim() !== "");
	if (valid.length === 0) return 0;
	await db.insert(geoServiceDeliverables).values(
		valid.map((item) => ({
			requestId,
			kind: item.kind,
			title: item.title.trim(),
			target: item.target.trim(),
			brief: item.brief.trim(),
			dueAt: item.dueAt,
			origin: item.origin,
		})),
	);
	await logEvent({
		requestId,
		side: "team",
		authorId: actor.id,
		authorName: actor.name,
		kind: "comment",
		body: `${valid.length} livrable(s) planifié(s) : ${valid.map((item) => item.title.trim()).join(" · ")}`,
	});
	return valid.length;
}

async function deliverableWithRequest(id: string) {
	const [row] = await db
		.select({ deliverable: geoServiceDeliverables, request: geoServiceRequests })
		.from(geoServiceDeliverables)
		.innerJoin(geoServiceRequests, eq(geoServiceRequests.id, geoServiceDeliverables.requestId))
		.where(eq(geoServiceDeliverables.id, id))
		.limit(1);
	if (!row) throw new ServiceError("not-found");
	return row;
}

export async function teamEditDeliverable(
	id: string,
	patch: { kind?: string; title?: string; target?: string; brief?: string; draft?: string; dueAt?: Date | null },
): Promise<void> {
	const { deliverable } = await deliverableWithRequest(id);
	// What the customer approved, or what is live, is not rewritten behind their back.
	if (deliverable.status === "approved" || deliverable.status === "published") {
		if (patch.draft !== undefined && patch.draft !== deliverable.draft) throw new ServiceError("locked");
	}
	if (patch.kind && !isDeliverableKind(patch.kind)) throw new ServiceError("kind");
	await db
		.update(geoServiceDeliverables)
		.set({
			...(patch.kind ? { kind: patch.kind } : {}),
			...(patch.title?.trim() ? { title: patch.title.trim() } : {}),
			...(patch.target !== undefined ? { target: patch.target.trim() } : {}),
			...(patch.brief !== undefined ? { brief: patch.brief } : {}),
			...(patch.draft !== undefined ? { draft: patch.draft } : {}),
			...(patch.dueAt !== undefined ? { dueAt: patch.dueAt } : {}),
		})
		.where(eq(geoServiceDeliverables.id, id));
}

export async function teamMoveDeliverable(
	actor: Actor,
	id: string,
	to: DeliverableStatus,
	options: { publishedUrl?: string; comment?: string },
): Promise<void> {
	const { deliverable, request } = await deliverableWithRequest(id);
	if (!canMoveDeliverable("team", deliverable.status, to)) throw new ServiceError("transition");
	if (to === "client_review" && deliverable.draft.trim() === "" && deliverable.kind !== "technical") {
		throw new ServiceError("draft-required");
	}
	const url = options.publishedUrl?.trim() ?? "";
	if (to === "published" && publishedUrlProblem(url)) throw new ServiceError("url-required");

	const updated = await db
		.update(geoServiceDeliverables)
		.set({
			status: to,
			...(to === "published" ? { publishedUrl: url, publishedAt: new Date() } : {}),
			// Sent back to work: the old approval no longer covers what will change.
			...(to === "in_progress" ? { approvedAt: null, approvedBy: null } : {}),
		})
		.where(and(eq(geoServiceDeliverables.id, id), eq(geoServiceDeliverables.status, deliverable.status)))
		.returning({ id: geoServiceDeliverables.id });
	if (updated.length === 0) throw new ServiceError("transition");

	await logEvent({
		requestId: request.id,
		deliverableId: id,
		side: "team",
		authorId: actor.id,
		authorName: actor.name,
		kind: "status",
		body: to,
	});
	const comment = options.comment?.trim() ?? "";
	if (comment) {
		await logEvent({
			requestId: request.id,
			deliverableId: id,
			side: "team",
			authorId: actor.id,
			authorName: actor.name,
			kind: "comment",
			body: comment,
		});
	}
	if (to === "client_review") await notifyClient(request, "review", deliverable.title, comment || undefined);
	if (to === "published") await notifyClient(request, "published", deliverable.title, url);
}

export async function teamComment(
	actor: Actor,
	requestId: string,
	deliverableId: string | null,
	body: string,
): Promise<void> {
	const [request] = await db.select().from(geoServiceRequests).where(eq(geoServiceRequests.id, requestId)).limit(1);
	if (!request) throw new ServiceError("not-found");
	const title = await commentTitle(requestId, deliverableId);
	await logEvent({
		requestId,
		deliverableId,
		side: "team",
		authorId: actor.id,
		authorName: actor.name,
		kind: "comment",
		body,
	});
	await notifyClient(request, "comment", title, body);
}
