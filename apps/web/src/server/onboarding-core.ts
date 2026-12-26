/** Split from onboarding.ts so a client component importing a server function
 * does not transitively pull in drizzle and pg. */

import { slugify } from "@workspace/lib/app-urls";
import { dedupeAliases, dedupeDomains } from "@workspace/lib/citations/domain-categories";
import { MAX_COMPETITORS, MAX_NAME_CHARS, MAX_PROMPTS } from "@workspace/lib/constants";
import { db } from "@workspace/lib/db/db";
import type { DbConnection } from "@workspace/lib/db/db-connection";
import { ensureOrganization } from "@workspace/lib/db/provisioning";
import { brands, competitors, prompts } from "@workspace/lib/db/schema";
import { claimNewBrandSlug, findUnusedBrandSlug } from "@workspace/lib/db/unique-names";
import {
	assertAllowed,
	assertCanAddPrompts,
	assertCompetitorCap,
	decidePromptCap,
	getBrandOrganizationId,
	withQuotaLock,
} from "@workspace/lib/entitlements";
import {
	isLanguageFor,
	MARKET_LANGUAGES,
	type MarketLanguage,
	marketFor,
	resolveAiLocale,
} from "@workspace/lib/markets";
import { computeSystemTags, sanitizeUserTags } from "@workspace/lib/tag-utils";
import { count, desc, eq, type SQL } from "drizzle-orm";
import { z } from "zod";
import { boundedList, domainText, nameText, promptTags, promptText, urlText } from "@/lib/input-limits";
import { createMultiplePromptJobSchedulers } from "@/lib/job-scheduler";

export class BrandConflictError extends Error {
	constructor(public readonly brandId: string) {
		super(`Brand "${brandId}" already exists.`);
		this.name = "BrandConflictError";
	}
}

export class BrandNotFoundError extends Error {
	constructor(public readonly brandId: string) {
		super(`Brand "${brandId}" not found.`);
		this.name = "BrandNotFoundError";
	}
}

const competitorInputSchema = z.object({
	name: nameText().min(1),
	domains: boundedList(domainText()).optional().default([]),
	aliases: boundedList(nameText()).optional().default([]),
});

const promptInputSchema = z.object({
	value: promptText(),
	tags: promptTags().optional().default([]),
	enabled: z.boolean().optional().default(true),
});

const aiCountrySchema = z
	.string()
	.length(2)
	.transform((code) => code.toUpperCase())
	.refine((code) => marketFor(code) !== undefined, { message: "Unsupported country" });
const aiLanguageSchema = z.enum(MARKET_LANGUAGES);

function offeredTogether({ country, language }: { country?: string | null; language?: string | null }): boolean {
	const market = marketFor(country);
	return !market || !language || isLanguageFor(market, language);
}
const notOffered = { message: "Language not offered for this country", path: ["aiLanguage"] };

/** A market the app offers: one of its countries, read in one of the languages offered there. */
export const aiMarketSchema = z
	.object({ country: aiCountrySchema, language: aiLanguageSchema })
	.refine(offeredTogether, { ...notOffered, path: ["language"] });

type CompetitorInput = z.infer<typeof competitorInputSchema>;
type PromptInput = z.infer<typeof promptInputSchema>;

export const createBrandInputSchema = z
	.object({
		id: z.string().min(1).max(MAX_NAME_CHARS),
		name: nameText().min(1),
		domains: boundedList(domainText()).min(1),
		aliases: boundedList(nameText()).optional(),
		competitors: z.array(competitorInputSchema).max(MAX_COMPETITORS).optional(),
		prompts: z.array(promptInputSchema).max(MAX_PROMPTS).optional(),
		/** Omitted, an admin key provisions a new organization — the only way to
		 * create one over the API. */
		organizationId: z.string().min(1).optional(),
		aiCountry: aiCountrySchema.optional(),
		aiLanguage: aiLanguageSchema.optional(),
	})
	.refine((body) => offeredTogether({ country: body.aiCountry, language: body.aiLanguage }), notOffered);

export const updateBrandBodySchema = z
	.object({
		brandName: nameText().min(1).optional(),
		domains: boundedList(domainText()).min(1).optional(),
		aliases: boundedList(nameText()).optional(),
		enabled: z.boolean().optional(),
		/** Null goes back to the market deduced from the website. */
		aiCountry: aiCountrySchema.nullable().optional(),
		aiLanguage: aiLanguageSchema.nullable().optional(),
	})
	.refine((body) => offeredTogether({ country: body.aiCountry, language: body.aiLanguage }), notOffered);

export const wizardOnboardingInputSchema = z.object({
	brandId: z.string().min(1),
	brandName: nameText().min(1).optional(),
	website: urlText().min(1).optional(),
	additionalDomains: boundedList(domainText()).optional(),
	aliases: boundedList(nameText()).optional(),
	competitors: z.array(competitorInputSchema).max(MAX_COMPETITORS).optional(),
	prompts: z.array(promptInputSchema).max(MAX_PROMPTS).optional(),
	market: aiMarketSchema.optional(),
});

export interface CreateBrandInput {
	id: string;
	name: string;
	website: string;
	additionalDomains?: string[];
	aliases?: string[];
	competitors?: CompetitorInput[];
	prompts?: PromptInput[];
	/** Null provisions one named after the brand id, which is right for an admin
	 * key standing up a tenant and wrong inside an existing workspace. */
	organizationId?: string | null;
	aiCountry?: string;
	aiLanguage?: string;
	conn?: DbConnection;
	afterCommit?: (task: () => Promise<unknown>) => void;
}

export interface UpdateBrandInput {
	brandId: string;
	brandName?: string;
	website?: string;
	additionalDomains?: string[];
	aliases?: string[];
	enabled?: boolean;
	aiCountry?: string | null;
	aiLanguage?: string | null;
	conn?: DbConnection;
}

export type WizardOnboardingInput = z.infer<typeof wizardOnboardingInputSchema>;

export interface BrandResult {
	id: string;
	name: string;
	organizationId: string;
	domains: string[];
	aliases: string[];
	enabled: boolean;
	onboarded: boolean;
	enabledModels: string[] | null;
	delayOverrideHours: number | null;
	/** Where AI answers are read, deduced from the website until someone chooses. */
	aiCountry: string;
	aiLanguage: MarketLanguage;
	createdAt: Date;
	updatedAt: Date;
}

function validateAndFormatWebsite(url: string): string {
	const trimmed = url.trim();
	const formatted = trimmed.startsWith("http://") || trimmed.startsWith("https://") ? trimmed : `https://${trimmed}`;
	const parsed = new URL(formatted);
	if (!["http:", "https:"].includes(parsed.protocol)) {
		throw new Error("Website URL must use http or https");
	}
	if (!parsed.hostname) {
		throw new Error("Website URL must have a valid hostname");
	}
	return formatted;
}

export function buildBrandResult(row: typeof brands.$inferSelect): BrandResult {
	const websiteHost = new URL(row.website).hostname.replace(/^www\./, "");
	const locale = resolveAiLocale(row);
	return {
		id: row.id,
		name: row.name,
		organizationId: row.organizationId,
		domains: [websiteHost, ...row.additionalDomains],
		aliases: row.aliases,
		enabled: row.enabled,
		onboarded: row.onboarded,
		enabledModels: row.enabledModels,
		delayOverrideHours: row.delayOverrideHours,
		aiCountry: locale.country,
		aiLanguage: locale.language,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

export class LanguageNotOfferedError extends Error {
	constructor(language: string, country: string) {
		super(`aiLanguage: "${language}" is not offered for ${country}`);
		this.name = "LanguageNotOfferedError";
	}
}

/** The language checked against the country the brand will have: the one sent, else the stored or deduced one. */
function checkLanguageOffered(
	existing: { website: string; aiCountry: string | null },
	input: Pick<UpdateBrandInput, "aiCountry" | "aiLanguage">,
	website: string,
): void {
	if (!input.aiLanguage) return;
	const country = input.aiCountry !== undefined ? input.aiCountry : existing.aiCountry;
	const { market } = resolveAiLocale({ website, aiCountry: country });
	if (!isLanguageFor(market, input.aiLanguage)) throw new LanguageNotOfferedError(input.aiLanguage, market.code);
}

export class InvalidDomainsError extends Error {
	constructor(message = "domains: at least one valid domain is required") {
		super(message);
		this.name = "InvalidDomainsError";
	}
}

function splitDomainsForStorage(domains: string[]): { website: string; additionalDomains: string[] } {
	const cleaned = dedupeDomains(domains);
	if (cleaned.length === 0) throw new InvalidDomainsError();
	const [primary, ...rest] = cleaned;
	return { website: `https://${primary}`, additionalDomains: rest };
}

export function apiCreateInputToInternal(input: z.infer<typeof createBrandInputSchema>): CreateBrandInput {
	const { website, additionalDomains } = splitDomainsForStorage(input.domains);
	return {
		id: input.id,
		name: input.name,
		website,
		additionalDomains,
		aliases: input.aliases,
		competitors: input.competitors,
		prompts: input.prompts,
		organizationId: input.organizationId ?? null,
		aiCountry: input.aiCountry,
		aiLanguage: input.aiLanguage,
	};
}

export function apiUpdateInputToInternal(
	brandId: string,
	input: z.infer<typeof updateBrandBodySchema>,
): UpdateBrandInput {
	const result: UpdateBrandInput = {
		brandId,
		brandName: input.brandName,
		aliases: input.aliases,
		enabled: input.enabled,
		aiCountry: input.aiCountry,
		aiLanguage: input.aiLanguage,
	};
	if (input.domains !== undefined) {
		const { website, additionalDomains } = splitDomainsForStorage(input.domains);
		result.website = website;
		result.additionalDomains = additionalDomains;
	}
	return result;
}

async function insertCompetitors(args: {
	brandId: string;
	websiteHost: string;
	source: { name: string; domains: string[]; aliases: string[] }[];
	conn?: DbConnection;
}): Promise<number> {
	if (args.source.length === 0) return 0;
	const conn = args.conn ?? db;

	const existing = await conn.query.competitors.findMany({
		where: eq(competitors.brandId, args.brandId),
	});
	const existingDomains = new Set(existing.flatMap((c) => c.domains));

	const toInsert: Array<{ brandId: string; name: string; domains: string[]; aliases: string[] }> = [];
	for (const c of args.source) {
		const cleaned = dedupeDomains(c.domains).filter((d) => d !== args.websiteHost);
		if (cleaned.length === 0) continue;
		if (cleaned.some((d) => existingDomains.has(d))) continue;
		toInsert.push({
			brandId: args.brandId,
			name: c.name.trim(),
			domains: cleaned,
			aliases: dedupeAliases(c.aliases),
		});
	}
	if (toInsert.length === 0) return 0;

	await assertCompetitorCap(args.brandId, toInsert.length, conn);

	await conn.insert(competitors).values(toInsert);
	return toInsert.length;
}

async function insertPrompts(args: {
	brandId: string;
	brandName: string;
	website: string;
	source: { value: string; tags: string[]; enabled: boolean }[];
	dedupeAgainstExisting: boolean;
	conn?: DbConnection;
	/** The brand row may still be uncommitted, so a lookup would find nothing. */
	organizationId?: string;
}): Promise<string[]> {
	if (args.source.length === 0) return [];
	const conn = args.conn ?? db;

	const seen = new Set<string>();
	if (args.dedupeAgainstExisting) {
		const existing = await conn.query.prompts.findMany({
			where: eq(prompts.brandId, args.brandId),
		});
		for (const p of existing) seen.add(p.value.toLowerCase());
	}

	const rows: Array<{
		brandId: string;
		value: string;
		enabled: boolean;
		tags: string[];
		systemTags: string[];
	}> = [];
	for (const p of args.source) {
		const value = p.value.trim();
		if (!value) continue;
		const key = value.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		rows.push({
			brandId: args.brandId,
			value,
			enabled: p.enabled,
			tags: p.tags,
			systemTags: computeSystemTags(value, args.brandName, args.website),
		});
	}
	if (rows.length === 0) return [];

	const [existing] = await conn.select({ count: count() }).from(prompts).where(eq(prompts.brandId, args.brandId));
	assertAllowed(decidePromptCap(existing?.count ?? 0, rows.length));
	const organizationId = args.organizationId ?? (await getBrandOrganizationId(args.brandId));
	await assertCanAddPrompts(organizationId, rows.filter((r) => r.enabled).length, args.conn);

	const inserted = await conn.insert(prompts).values(rows).returning({ id: prompts.id });
	return inserted.map((r) => r.id);
}

export async function createBrand(input: CreateBrandInput): Promise<BrandResult> {
	const formattedWebsite = validateAndFormatWebsite(input.website);
	const websiteHost = new URL(formattedWebsite).hostname.replace(/^www\./, "");

	const additionalDomains = dedupeDomains(input.additionalDomains ?? []).filter((d) => d !== websiteHost);
	const aliases = dedupeAliases(input.aliases ?? []);

	// One transaction for the whole aggregate: a brand with none of its prompts
	// cannot be retried past BrandConflictError.
	const organizationId = input.organizationId ?? input.id;
	const write = async (tx: DbConnection) => {
		if (!input.organizationId) {
			await ensureOrganization({ id: input.id, name: input.name }, tx);
		}
		const slug = await findUnusedBrandSlug(organizationId, slugify(input.name, "brand"), tx);

		const [inserted] = await tx
			.insert(brands)
			.values({
				id: input.id,
				organizationId,
				name: input.name,
				slug,
				website: formattedWebsite,
				additionalDomains,
				aliases,
				enabled: true,
				onboarded: true,
				aiCountry: input.aiCountry ?? null,
				aiLanguage: input.aiLanguage ?? null,
			})
			.onConflictDoNothing({ target: brands.id })
			.returning({ id: brands.id });
		if (!inserted) throw new BrandConflictError(input.id);

		await insertCompetitors({
			brandId: input.id,
			websiteHost,
			source: (input.competitors ?? []).map((c) => ({
				name: c.name,
				domains: c.domains ?? [],
				aliases: c.aliases ?? [],
			})),
			conn: tx,
		});

		return await insertPrompts({
			brandId: input.id,
			brandName: input.name,
			website: formattedWebsite,
			source: (input.prompts ?? []).map((p) => ({
				value: p.value,
				tags: sanitizeUserTags(p.tags ?? []),
				enabled: p.enabled ?? true,
			})),
			dedupeAgainstExisting: false,
			conn: tx,
			organizationId,
		});
	};
	const promptIds = input.conn ? await write(input.conn) : await claimNewBrandSlug(() => db.transaction(write));

	// A scheduler for a rolled-back prompt would outlive it, and it queries
	// through the pool.
	const schedule = () => createMultiplePromptJobSchedulers(promptIds);
	if (input.afterCommit) input.afterCommit(schedule);
	else await schedule();

	const refreshed = await (input.conn ?? db).query.brands.findFirst({ where: eq(brands.id, input.id) });
	return buildBrandResult(refreshed!);
}

export async function updateBrand(input: UpdateBrandInput): Promise<BrandResult> {
	const conn = input.conn ?? db;
	const existing = await conn.query.brands.findFirst({ where: eq(brands.id, input.brandId) });
	if (!existing) throw new BrandNotFoundError(input.brandId);

	const formattedWebsite = input.website ? validateAndFormatWebsite(input.website) : null;
	const websiteHost = formattedWebsite
		? new URL(formattedWebsite).hostname.replace(/^www\./, "")
		: existing.website
			? new URL(existing.website).hostname.replace(/^www\./, "")
			: null;

	const patch: Partial<typeof brands.$inferInsert> = { updatedAt: new Date() };
	if (input.brandName !== undefined) patch.name = input.brandName;
	if (formattedWebsite !== null) patch.website = formattedWebsite;
	if (input.additionalDomains !== undefined) {
		patch.additionalDomains = dedupeDomains(input.additionalDomains).filter((d) => d !== websiteHost);
	}
	if (input.aliases !== undefined) patch.aliases = dedupeAliases(input.aliases);
	if (input.enabled !== undefined) patch.enabled = input.enabled;
	if (input.aiCountry !== undefined) patch.aiCountry = input.aiCountry;
	if (input.aiLanguage !== undefined) patch.aiLanguage = input.aiLanguage;
	checkLanguageOffered(existing, input, formattedWebsite ?? existing.website);

	await conn.update(brands).set(patch).where(eq(brands.id, input.brandId));
	const refreshed = await conn.query.brands.findFirst({ where: eq(brands.id, input.brandId) });
	return buildBrandResult(refreshed!);
}

export async function saveWizardOnboarding(input: WizardOnboardingInput): Promise<BrandResult> {
	const owner = await db.query.brands.findFirst({
		where: eq(brands.id, input.brandId),
		columns: { organizationId: true },
	});
	if (!owner) throw new BrandNotFoundError(input.brandId);

	// One transaction under the quota lock: a refused prompt or competitor count must
	// leave the brand untouched and still onboarding, and two racing saves must not
	// both spend the same last slot.
	const wizardPromptIds = await withQuotaLock(owner.organizationId, async (tx) => {
		const updated = await updateBrand({
			brandId: input.brandId,
			brandName: input.brandName,
			website: input.website,
			additionalDomains: input.additionalDomains,
			aliases: input.aliases,
			aiCountry: input.market?.country,
			aiLanguage: input.market?.language,
			conn: tx,
		});
		const existing = await tx.query.brands.findFirst({ where: eq(brands.id, input.brandId) });
		if (!existing) throw new BrandNotFoundError(input.brandId);

		await insertCompetitors({
			brandId: input.brandId,
			websiteHost: new URL(existing.website).hostname.replace(/^www\./, ""),
			source: (input.competitors ?? []).map((c) => ({
				name: c.name,
				domains: c.domains ?? [],
				aliases: c.aliases ?? [],
			})),
			conn: tx,
		});

		const promptIds = await insertPrompts({
			brandId: input.brandId,
			brandName: updated.name,
			website: existing.website,
			source: (input.prompts ?? []).map((p) => ({
				value: p.value,
				tags: sanitizeUserTags(p.tags ?? []),
				enabled: p.enabled ?? true,
			})),
			dedupeAgainstExisting: true,
			conn: tx,
			organizationId: existing.organizationId,
		});

		await tx.update(brands).set({ onboarded: true, updatedAt: new Date() }).where(eq(brands.id, input.brandId));
		return promptIds;
	});
	await createMultiplePromptJobSchedulers(wizardPromptIds);

	const refreshed = await db.query.brands.findFirst({ where: eq(brands.id, input.brandId) });
	return buildBrandResult(refreshed!);
}

export interface ListBrandsFilters {
	limit?: number;
	offset?: number;
	scope?: SQL;
}

export async function listBrands(filters: ListBrandsFilters): Promise<{ data: BrandResult[]; total: number }> {
	const where = filters.scope;
	const [totals] = await db.select({ count: count() }).from(brands).where(where);
	let query = db.select().from(brands).where(where).orderBy(desc(brands.createdAt)).$dynamic();
	if (filters.limit !== undefined) query = query.limit(filters.limit).offset(filters.offset ?? 0);
	const rows = await query;

	return { data: rows.map(buildBrandResult), total: totals?.count ?? 0 };
}
