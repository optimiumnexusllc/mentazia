/** Reads and writes behind the Exactitude page, the API, the digest and the GEO plan. */

import { and, desc, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { promptRuns, prompts } from "../db/schema";
import {
	type AccuracyError,
	accuracyErrorOccurrences,
	accuracyErrors,
	brandFacts,
	factChecks,
} from "../db/schema-facts";
import {
	ERROR_STATUSES,
	type ErrorStatus,
	FACT_CATEGORIES,
	FACT_IMPORTANCES,
	MAX_FACTS,
	OPEN_ERROR_STATUSES,
} from "./catalog";
import { accuracyRate, bySeverity, canSetStatus, manualStatusPatch, probableSources } from "./errors";

const MAX_VALUE_CHARS = 1000;
const MAX_LABEL_CHARS = 200;

export const factInputSchema = z.object({
	id: z.uuid().optional(),
	category: z.enum(FACT_CATEGORIES),
	label: z.string().trim().min(1).max(MAX_LABEL_CHARS),
	value: z.string().trim().min(1).max(MAX_VALUE_CHARS),
	evidence: z.string().trim().max(MAX_VALUE_CHARS).default(""),
	importance: z.enum(FACT_IMPORTANCES).default("medium"),
});
export type FactInput = z.input<typeof factInputSchema>;

export const factSheetSchema = z.array(factInputSchema).max(MAX_FACTS);

export interface FactView {
	id: string;
	category: string;
	label: string;
	value: string;
	evidence: string;
	importance: string;
	updatedAt: string;
}

export async function listFacts(brandId: string, conn: DbConnection = db): Promise<FactView[]> {
	const rows = await conn
		.select()
		.from(brandFacts)
		.where(eq(brandFacts.brandId, brandId))
		.orderBy(brandFacts.position, brandFacts.createdAt);
	return rows.map((row) => ({
		id: row.id,
		category: row.category,
		label: row.label,
		value: row.value,
		evidence: row.evidence,
		importance: row.importance,
		updatedAt: row.updatedAt.toISOString(),
	}));
}

type ParsedFact = z.output<typeof factInputSchema>;

async function writeFact(
	tx: DbConnection,
	brandId: string,
	position: number,
	fact: ParsedFact,
	existing: Map<string, typeof brandFacts.$inferSelect>,
): Promise<void> {
	const { id, ...values } = fact;
	const previous = id ? existing.get(id) : undefined;
	if (!previous) {
		await tx.insert(brandFacts).values({ brandId, position, ...values });
		return;
	}
	const changed = (Object.keys(values) as (keyof typeof values)[]).some((key) => previous[key] !== values[key]);
	if (!changed && previous.position === position) return;
	// A move alone keeps the fact's date: its value is no newer.
	const set = changed ? { position, ...values } : { position, updatedAt: previous.updatedAt };
	await tx.update(brandFacts).set(set).where(eq(brandFacts.id, previous.id));
}

/**
 * The sheet as the customer validated it: facts keep their ids (errors point at them), the
 * ones left out are deleted, and a fact's date moves only when something about it changed.
 */
export async function saveFacts(brandId: string, input: FactInput[], conn: DbConnection = db): Promise<number> {
	const facts = factSheetSchema.parse(input);
	return conn.transaction(async (tx) => {
		const existing = await tx.select().from(brandFacts).where(eq(brandFacts.brandId, brandId));
		const byId = new Map(existing.map((row) => [row.id, row]));
		const kept = facts.flatMap((fact) => (fact.id && byId.has(fact.id) ? [fact.id] : []));
		await tx
			.delete(brandFacts)
			.where(and(eq(brandFacts.brandId, brandId), kept.length > 0 ? notInArray(brandFacts.id, kept) : undefined));
		for (const [position, fact] of facts.entries()) await writeFact(tx, brandId, position, fact, byId);
		return facts.length;
	});
}

export interface ModelAccuracy {
	model: string;
	answers: number;
	supported: number;
	contradicted: number;
	unverifiable: number;
	/** Share of judged claims that were right; null when nothing could be judged. */
	rate: number | null;
}

export interface AccuracyOverview {
	since: string;
	answers: number;
	rate: number | null;
	models: ModelAccuracy[];
	statusCounts: Record<ErrorStatus, number>;
}

const DAY_MS = 86_400_000;
export const OVERVIEW_DAYS = 30;

export async function accuracyOverview(
	brandId: string,
	{ days = OVERVIEW_DAYS, now = new Date() } = {},
	conn: DbConnection = db,
): Promise<AccuracyOverview> {
	const since = new Date(now.getTime() - days * DAY_MS);
	const [rows, statuses] = await Promise.all([
		conn
			.select({
				model: factChecks.model,
				answers: sql<number>`count(*)::int`,
				supported: sql<number>`coalesce(sum(${factChecks.supported}), 0)::int`,
				contradicted: sql<number>`coalesce(sum(${factChecks.contradicted}), 0)::int`,
				unverifiable: sql<number>`coalesce(sum(${factChecks.unverifiable}), 0)::int`,
			})
			.from(factChecks)
			.where(and(eq(factChecks.brandId, brandId), gte(factChecks.runAt, since)))
			.groupBy(factChecks.model),
		conn
			.select({ status: accuracyErrors.status, n: sql<number>`count(*)::int` })
			.from(accuracyErrors)
			.where(eq(accuracyErrors.brandId, brandId))
			.groupBy(accuracyErrors.status),
	]);
	const models = rows
		.map((row) => ({ ...row, rate: accuracyRate(row.supported, row.contradicted) }))
		.sort((a, b) => b.answers - a.answers);
	const total = models.reduce(
		(sum, row) => ({ supported: sum.supported + row.supported, contradicted: sum.contradicted + row.contradicted }),
		{ supported: 0, contradicted: 0 },
	);
	const found = new Map(statuses.map((row) => [row.status, row.n]));
	const statusCounts = Object.fromEntries(ERROR_STATUSES.map((status) => [status, found.get(status) ?? 0])) as Record<
		ErrorStatus,
		number
	>;
	return {
		since: since.toISOString(),
		answers: models.reduce((sum, row) => sum + row.answers, 0),
		rate: accuracyRate(total.supported, total.contradicted),
		models,
		statusCounts,
	};
}

export interface ErrorView {
	id: string;
	factId: string | null;
	factLabel: string;
	category: string;
	importance: string;
	expected: string;
	stated: string;
	status: string;
	firstSeenAt: string;
	lastSeenAt: string;
	occurrences: number;
	models: string[];
	cleanDays: number;
	sources: { domain: string; count: number }[];
}

function errorView(error: AccuracyError, sources: ErrorView["sources"]): ErrorView {
	return {
		id: error.id,
		factId: error.factId,
		factLabel: error.factLabel,
		category: error.category,
		importance: error.importance,
		expected: error.expected,
		stated: error.stated,
		status: error.status,
		firstSeenAt: error.firstSeenAt.toISOString(),
		lastSeenAt: error.lastSeenAt.toISOString(),
		occurrences: error.occurrences,
		models: error.models,
		cleanDays: error.cleanDays,
		sources,
	};
}

const MAX_LISTED_ERRORS = 200;

/** Gravest first, each with the domains its answers cited most. */
export async function listErrors(
	brandId: string,
	{ statuses = [...OPEN_ERROR_STATUSES] as string[], since }: { statuses?: string[]; since?: Date } = {},
	conn: DbConnection = db,
): Promise<ErrorView[]> {
	const errors = await conn
		.select()
		.from(accuracyErrors)
		.where(
			and(
				eq(accuracyErrors.brandId, brandId),
				inArray(accuracyErrors.status, statuses),
				since ? gte(accuracyErrors.firstSeenAt, since) : undefined,
			),
		)
		.orderBy(desc(accuracyErrors.lastSeenAt))
		.limit(MAX_LISTED_ERRORS);
	if (errors.length === 0) return [];
	const occurrences = await conn
		.select({ errorId: accuracyErrorOccurrences.errorId, sources: accuracyErrorOccurrences.sources })
		.from(accuracyErrorOccurrences)
		.where(
			inArray(
				accuracyErrorOccurrences.errorId,
				errors.map((error) => error.id),
			),
		);
	const byError = occurrences.reduce(
		(map, occurrence) => map.set(occurrence.errorId, [...(map.get(occurrence.errorId) ?? []), occurrence]),
		new Map<string, { sources: string[] }[]>(),
	);
	return [...errors].sort(bySeverity).map((error) => errorView(error, probableSources(byError.get(error.id) ?? [])));
}

export interface OccurrenceView {
	runId: string;
	model: string;
	question: string;
	excerpt: string;
	sources: string[];
	seenAt: string;
}

const MAX_OCCURRENCES_SHOWN = 20;

export async function errorDetail(
	brandId: string,
	errorId: string,
	conn: DbConnection = db,
): Promise<{ error: ErrorView; occurrences: OccurrenceView[] } | null> {
	const [error] = await conn
		.select()
		.from(accuracyErrors)
		.where(and(eq(accuracyErrors.brandId, brandId), eq(accuracyErrors.id, errorId)));
	if (!error) return null;
	const [rows, cited] = await Promise.all([
		conn
			.select({
				runId: accuracyErrorOccurrences.runId,
				model: accuracyErrorOccurrences.model,
				question: prompts.value,
				excerpt: accuracyErrorOccurrences.excerpt,
				sources: accuracyErrorOccurrences.sources,
				seenAt: accuracyErrorOccurrences.seenAt,
			})
			.from(accuracyErrorOccurrences)
			.innerJoin(promptRuns, eq(promptRuns.id, accuracyErrorOccurrences.runId))
			.innerJoin(prompts, eq(prompts.id, promptRuns.promptId))
			.where(eq(accuracyErrorOccurrences.errorId, errorId))
			.orderBy(desc(accuracyErrorOccurrences.seenAt))
			.limit(MAX_OCCURRENCES_SHOWN),
		conn
			.select({ sources: accuracyErrorOccurrences.sources })
			.from(accuracyErrorOccurrences)
			.where(eq(accuracyErrorOccurrences.errorId, errorId)),
	]);
	return {
		error: errorView(error, probableSources(cited)),
		occurrences: rows.map((row) => ({ ...row, seenAt: row.seenAt.toISOString() })),
	};
}

/** False when the error is not the brand's or already has that status. */
export async function setErrorStatus(
	brandId: string,
	errorId: string,
	status: string,
	{ now = new Date() } = {},
	conn: DbConnection = db,
): Promise<boolean> {
	const [error] = await conn
		.select({ status: accuracyErrors.status })
		.from(accuracyErrors)
		.where(and(eq(accuracyErrors.brandId, brandId), eq(accuracyErrors.id, errorId)));
	if (!error || !canSetStatus(error.status, status)) return false;
	await conn.update(accuracyErrors).set(manualStatusPatch(status, now)).where(eq(accuracyErrors.id, errorId));
	return true;
}

/** Errors first seen since `since` and still open, for the weekly digest. */
export function newErrorsSince(brandId: string, since: Date, conn: DbConnection = db): Promise<ErrorView[]> {
	return listErrors(brandId, { since }, conn);
}
