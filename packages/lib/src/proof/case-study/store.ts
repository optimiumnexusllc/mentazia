/** Consent, generation and publication of case studies. The public read never returns a brand id. */

import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "../../db/db";
import { brands, competitors } from "../../db/schema";
import { type CaseStudyNaming, caseStudies, caseStudyConsents } from "../../db/schema-proof";
import { buildCaseStudy, type CaseStudyData, displayNameFor } from "./build";
import { ANONYMIZED_LABEL_MAX, consentText } from "./consent";
import { type CaseStudyRequest, loadCaseStudyInput } from "./load";
import { type IdentifyingTerms, namesWhatItMustNot, sanitizeCaseStudy } from "./privacy";

export interface ConsentView {
	naming: CaseStudyNaming;
	anonymizedLabel: string | null;
	consentText: string;
	grantedByEmail: string;
	grantedAt: Date;
	withdrawnAt: Date | null;
}

export async function brandConsent(brandId: string): Promise<ConsentView | null> {
	const [row] = await db.select().from(caseStudyConsents).where(eq(caseStudyConsents.brandId, brandId)).limit(1);
	return row ?? null;
}

const activeConsent = async (brandId: string) => {
	const consent = await brandConsent(brandId);
	return consent && !consent.withdrawnAt ? consent : null;
};

export async function grantConsent(
	brandId: string,
	input: { naming: CaseStudyNaming; anonymizedLabel: string | null; locale: "fr" | "en" },
	by: { userId: string; email: string },
): Promise<ConsentView> {
	const [brand] = await db.select({ name: brands.name }).from(brands).where(eq(brands.id, brandId)).limit(1);
	if (!brand) throw new Error("Brand not found");
	const label =
		input.naming === "anonymized" ? (input.anonymizedLabel?.trim().slice(0, ANONYMIZED_LABEL_MAX) ?? "") : null;
	if (input.naming === "anonymized" && !label) throw new Error("An anonymized study needs a description");
	const values = {
		brandId,
		naming: input.naming,
		anonymizedLabel: label,
		consentText: consentText(input.naming, brand.name, label, input.locale),
		grantedBy: by.userId,
		grantedByEmail: by.email,
		grantedAt: new Date(),
		withdrawnAt: null,
		withdrawnBy: null,
	};
	await db.transaction(async (tx) => {
		await tx
			.insert(caseStudyConsents)
			.values(values)
			.onConflictDoUpdate({ target: caseStudyConsents.brandId, set: values });
		// A study published under the previous terms must not stay up under new ones.
		await tx
			.update(caseStudies)
			.set({ status: "unpublished" })
			.where(and(eq(caseStudies.brandId, brandId), eq(caseStudies.status, "published")));
	});
	return values;
}

export async function withdrawConsent(brandId: string, userId: string): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.update(caseStudyConsents)
			.set({ withdrawnAt: new Date(), withdrawnBy: userId })
			.where(and(eq(caseStudyConsents.brandId, brandId), isNull(caseStudyConsents.withdrawnAt)));
		await tx
			.update(caseStudies)
			.set({ status: "unpublished" })
			.where(and(eq(caseStudies.brandId, brandId), eq(caseStudies.status, "published")));
	});
}

export function caseStudySlug(displayName: string): string {
	const base = displayName
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 60);
	return `${base || "etude"}-${randomBytes(6)
		.toString("base64url")
		.toLowerCase()
		.replace(/[^a-z0-9]/g, "x")}`;
}

export type GenerateResult =
	| { ok: true; id: string; slug: string; data: CaseStudyData }
	| { ok: false; code: "no-consent" | "no-brand" | "no-actions" };

export async function generateCaseStudy(
	brandId: string,
	request: CaseStudyRequest,
	generatedBy: string,
): Promise<GenerateResult> {
	const consent = await activeConsent(brandId);
	if (!consent) return { ok: false, code: "no-consent" };
	const loaded = await loadCaseStudyInput(brandId, consent, request);
	if (!loaded.ok) return loaded;
	const data = buildCaseStudy(loaded.input);
	const slug = caseStudySlug(data.displayName);
	const [row] = await db
		.insert(caseStudies)
		.values({ brandId, slug, naming: consent.naming, displayName: data.displayName, data, generatedBy })
		.returning({ id: caseStudies.id });
	if (!row) throw new Error("case study not saved");
	return { ok: true, id: row.id, slug, data };
}

export type PublishRefusal = "not-found" | "no-consent" | "naming-changed" | "insufficient" | "identifying-text";

/** The brand's name, sites and competitors, per brand: what a study may not show beyond its consent. */
async function identifyingTerms(brandIds: readonly string[]): Promise<Map<string, IdentifyingTerms>> {
	const ids = [...new Set(brandIds)];
	if (ids.length === 0) return new Map();
	const [brandRows, competitorRows] = await Promise.all([
		db
			.select({
				id: brands.id,
				name: brands.name,
				website: brands.website,
				additionalDomains: brands.additionalDomains,
			})
			.from(brands)
			.where(inArray(brands.id, ids)),
		db
			.select({
				brandId: competitors.brandId,
				name: competitors.name,
				aliases: competitors.aliases,
				domains: competitors.domains,
			})
			.from(competitors)
			.where(inArray(competitors.brandId, ids)),
	]);
	return new Map(
		brandRows.map((brand) => [
			brand.id,
			{
				brandName: brand.name,
				domains: [brand.website, ...brand.additionalDomains],
				competitors: competitorRows.filter((row) => row.brandId === brand.id),
			},
		]),
	);
}

export async function publishCaseStudy(id: string, publishedBy: string): Promise<PublishRefusal | null> {
	const [study] = await db.select().from(caseStudies).where(eq(caseStudies.id, id)).limit(1);
	if (!study) return "not-found";
	const consent = await activeConsent(study.brandId);
	if (!consent) return "no-consent";
	const [brand] = await db.select({ name: brands.name }).from(brands).where(eq(brands.id, study.brandId)).limit(1);
	if (consent.naming !== study.naming || displayNameFor(brand?.name ?? "", consent) !== study.displayName) {
		return "naming-changed";
	}
	const data = sanitizeCaseStudy(study.data as CaseStudyData);
	if (!data.sufficient) return "insufficient";
	const terms = (await identifyingTerms([study.brandId])).get(study.brandId);
	if (!terms || namesWhatItMustNot(data, terms)) return "identifying-text";
	await db.transaction(async (tx) => {
		await tx
			.update(caseStudies)
			.set({ status: "unpublished" })
			.where(and(eq(caseStudies.brandId, study.brandId), eq(caseStudies.status, "published")));
		await tx
			.update(caseStudies)
			.set({ status: "published", publishedAt: new Date(), publishedBy, data })
			.where(eq(caseStudies.id, id));
	});
	return null;
}

export async function unpublishCaseStudy(id: string): Promise<void> {
	await db.update(caseStudies).set({ status: "unpublished" }).where(eq(caseStudies.id, id));
}

export interface CaseStudySummary {
	id: string;
	brandId: string;
	brandName: string;
	slug: string;
	status: string;
	displayName: string;
	naming: CaseStudyNaming;
	generatedAt: Date;
	publishedAt: Date | null;
	data: CaseStudyData;
}

export async function listCaseStudies(brandId?: string): Promise<CaseStudySummary[]> {
	const rows = await db
		.select({
			id: caseStudies.id,
			brandId: caseStudies.brandId,
			brandName: brands.name,
			slug: caseStudies.slug,
			status: caseStudies.status,
			displayName: caseStudies.displayName,
			naming: caseStudies.naming,
			generatedAt: caseStudies.generatedAt,
			publishedAt: caseStudies.publishedAt,
			data: caseStudies.data,
		})
		.from(caseStudies)
		.innerJoin(brands, eq(brands.id, caseStudies.brandId))
		.where(brandId ? eq(caseStudies.brandId, brandId) : undefined)
		.orderBy(desc(caseStudies.generatedAt))
		.limit(200);
	return rows.map((row) => ({ ...row, data: sanitizeCaseStudy(row.data as CaseStudyData) }));
}

export async function caseStudyById(id: string): Promise<CaseStudySummary | null> {
	const rows = await db
		.select({ brandId: caseStudies.brandId })
		.from(caseStudies)
		.where(eq(caseStudies.id, id))
		.limit(1);
	const brandId = rows[0]?.brandId;
	if (!brandId) return null;
	return (await listCaseStudies(brandId)).find((study) => study.id === id) ?? null;
}

export interface PublicCaseStudy {
	slug: string;
	displayName: string;
	publishedAt: Date | null;
	data: CaseStudyData;
}

/**
 * Published studies whose brand's consent still stands; nothing that identifies the brand beyond what it allowed.
 * A study that would name more (one stored before action titles were fixed wording, or a brand renamed since)
 * is taken down rather than shown.
 */
export async function publishedCaseStudies(slug?: string): Promise<PublicCaseStudy[]> {
	const rows = await db
		.select({
			id: caseStudies.id,
			brandId: caseStudies.brandId,
			slug: caseStudies.slug,
			displayName: caseStudies.displayName,
			publishedAt: caseStudies.publishedAt,
			data: caseStudies.data,
		})
		.from(caseStudies)
		.innerJoin(caseStudyConsents, eq(caseStudyConsents.brandId, caseStudies.brandId))
		.where(
			and(
				eq(caseStudies.status, "published"),
				isNull(caseStudyConsents.withdrawnAt),
				eq(caseStudyConsents.naming, caseStudies.naming),
				slug ? eq(caseStudies.slug, slug) : undefined,
			),
		)
		.orderBy(desc(caseStudies.publishedAt))
		.limit(100);
	const terms = await identifyingTerms(rows.map((row) => row.brandId));
	const shown: PublicCaseStudy[] = [];
	const leaking: string[] = [];
	for (const row of rows) {
		const data = sanitizeCaseStudy(row.data as CaseStudyData);
		const brandTerms = terms.get(row.brandId);
		if (!brandTerms || namesWhatItMustNot(data, brandTerms)) {
			leaking.push(row.id);
			continue;
		}
		shown.push({ slug: row.slug, displayName: row.displayName, publishedAt: row.publishedAt, data });
	}
	if (leaking.length > 0) {
		await db.update(caseStudies).set({ status: "unpublished" }).where(inArray(caseStudies.id, leaking));
	}
	return shown;
}
