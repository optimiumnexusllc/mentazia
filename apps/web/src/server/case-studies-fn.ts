/**
 * Case studies: a brand's administrators give or withdraw consent; the instance's administrators generate,
 * check and publish the study. Brand-side reads only ever return that brand's own studies.
 */

import { createServerFn } from "@tanstack/react-start";
import { getLocale } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import { caseStudyConsents } from "@workspace/lib/db/schema-proof";
import { ANONYMIZED_LABEL_MAX, type CaseStudyData } from "@workspace/lib/proof/case-study";
import {
	brandConsent,
	generateCaseStudy,
	grantConsent,
	listCaseStudies,
	publishCaseStudy,
	unpublishCaseStudy,
	withdrawConsent,
} from "@workspace/lib/proof/case-study/store";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { isAdmin, requireAuthSession, requireBrandAdmin, requireBrandSession } from "@/lib/auth/helpers";

async function requireAdmin() {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return session;
}

export interface ConsentInfo {
	naming: "named" | "anonymized";
	anonymizedLabel: string | null;
	consentText: string;
	grantedByEmail: string;
	grantedAt: string;
	withdrawnAt: string | null;
}

export interface StudyInfo {
	id: string;
	slug: string;
	status: string;
	displayName: string;
	generatedAt: string;
	publishedAt: string | null;
	data: CaseStudyData;
}

const consentInfo = (consent: Awaited<ReturnType<typeof brandConsent>>): ConsentInfo | null =>
	consent
		? {
				naming: consent.naming,
				anonymizedLabel: consent.anonymizedLabel,
				consentText: consent.consentText,
				grantedByEmail: consent.grantedByEmail,
				grantedAt: consent.grantedAt.toISOString(),
				withdrawnAt: consent.withdrawnAt?.toISOString() ?? null,
			}
		: null;

const studyInfo = (study: Awaited<ReturnType<typeof listCaseStudies>>[number]): StudyInfo => ({
	id: study.id,
	slug: study.slug,
	status: study.status,
	displayName: study.displayName,
	generatedAt: study.generatedAt.toISOString(),
	publishedAt: study.publishedAt?.toISOString() ?? null,
	data: study.data,
});

const brandInput = z.object({ brandId: z.string().min(1) });

export const getBrandCaseStudyFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandSession(data.brandId);
		const [brand] = await db.select({ name: brands.name }).from(brands).where(eq(brands.id, data.brandId)).limit(1);
		const [consent, studies] = await Promise.all([brandConsent(data.brandId), listCaseStudies(data.brandId)]);
		return { brandName: brand?.name ?? "", consent: consentInfo(consent), studies: studies.map(studyInfo) };
	});

const namingInput = z.discriminatedUnion("naming", [
	z.object({ naming: z.literal("named") }),
	z.object({ naming: z.literal("anonymized"), anonymizedLabel: z.string().trim().min(3).max(ANONYMIZED_LABEL_MAX) }),
]);

export const grantCaseStudyConsentFn = createServerFn({ method: "POST" })
	.validator(brandInput.and(namingInput).and(z.object({ agreed: z.literal(true) })))
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		const consent = await grantConsent(
			data.brandId,
			{
				naming: data.naming,
				anonymizedLabel: data.naming === "anonymized" ? data.anonymizedLabel : null,
				locale: getLocale() === "en" ? "en" : "fr",
			},
			{ userId: session.user.id, email: session.user.email ?? "" },
		);
		return consentInfo(consent);
	});

export const withdrawCaseStudyConsentFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		await withdrawConsent(data.brandId, session.user.id);
		return { ok: true };
	});

export interface AdminCaseStudies {
	brands: Array<{ brandId: string; brandName: string; consent: ConsentInfo }>;
	studies: Array<StudyInfo & { brandId: string; brandName: string }>;
}

export const listCaseStudiesAdminFn = createServerFn({ method: "GET" }).handler(async (): Promise<AdminCaseStudies> => {
	await requireAdmin();
	const [consents, studies] = await Promise.all([
		db
			.select({ brandId: caseStudyConsents.brandId, brandName: brands.name, consent: caseStudyConsents })
			.from(caseStudyConsents)
			.innerJoin(brands, eq(brands.id, caseStudyConsents.brandId))
			.orderBy(desc(caseStudyConsents.grantedAt))
			.limit(200),
		listCaseStudies(),
	]);
	return {
		brands: consents.flatMap((row) => {
			const consent = consentInfo(row.consent);
			return consent ? [{ brandId: row.brandId, brandName: row.brandName, consent }] : [];
		}),
		studies: studies.map((study) => ({ ...studyInfo(study), brandId: study.brandId, brandName: study.brandName })),
	};
});

export const generateCaseStudyFn = createServerFn({ method: "POST" })
	.validator(
		brandInput.and(
			z.object({
				pivot: z.string().date().nullable(),
				windowDays: z.number().int().min(14).max(90),
			}),
		),
	)
	.handler(async ({ data }) => {
		const session = await requireAdmin();
		const result = await generateCaseStudy(
			data.brandId,
			{ pivot: data.pivot ? new Date(`${data.pivot}T00:00:00Z`) : undefined, windowDays: data.windowDays },
			session.user.email ?? session.user.id,
		);
		return result.ok ? { ok: true as const, id: result.id, sufficient: result.data.sufficient } : result;
	});

export const publishCaseStudyFn = createServerFn({ method: "POST" })
	.validator(z.object({ id: z.string().uuid(), publish: z.boolean() }))
	.handler(async ({ data }) => {
		const session = await requireAdmin();
		if (!data.publish) {
			await unpublishCaseStudy(data.id);
			return { ok: true as const };
		}
		const refusal = await publishCaseStudy(data.id, session.user.email ?? session.user.id);
		return refusal ? { ok: false as const, code: refusal } : { ok: true as const };
	});
