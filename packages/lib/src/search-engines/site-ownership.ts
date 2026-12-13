/**
 * Which Search Console and GA4 properties a brand may read: only those on the
 * domain it proved it controls, and not one another organization already reads
 * for the same verified site.
 */

import { and, eq, ne } from "drizzle-orm";
import { db } from "../db/db";
import { brandSearchSettings, brands } from "../db/schema";
import { brandSiteVerifications } from "../db/schema-agency";
import { aiCollectSettings } from "../db/schema-ai-bots";
import {
	findProof,
	generateVerificationToken,
	hostInDomain,
	searchConsoleOnDomain,
	siteDomain,
	type VerificationDeps,
	type VerificationMethod,
} from "./site-verification";

export type OwnershipRefusal = "unverified" | "domain-mismatch" | "linked-elsewhere";

export interface SiteVerificationState {
	token: string;
	/** The domain to prove: the brand's website, without "www.". */
	domain: string | null;
	website: string;
	verified: boolean;
	method: VerificationMethod | null;
	verifiedAt: Date | null;
	checkedAt: Date | null;
}

async function brandRow(brandId: string): Promise<{ website: string; organizationId: string }> {
	const [brand] = await db
		.select({ website: brands.website, organizationId: brands.organizationId })
		.from(brands)
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!brand) throw new Error("brand");
	return brand;
}

async function verificationRow(brandId: string) {
	await db
		.insert(brandSiteVerifications)
		.values({ brandId, token: generateVerificationToken() })
		.onConflictDoNothing({ target: brandSiteVerifications.brandId });
	const [row] = await db
		.select()
		.from(brandSiteVerifications)
		.where(eq(brandSiteVerifications.brandId, brandId))
		.limit(1);
	if (!row) throw new Error("brand");
	return row;
}

export async function siteVerification(brandId: string): Promise<SiteVerificationState> {
	const [brand, row] = await Promise.all([brandRow(brandId), verificationRow(brandId)]);
	const domain = siteDomain(brand.website);
	const verified = Boolean(row.verifiedAt && domain && row.domain === domain);
	return {
		token: row.token,
		domain,
		website: brand.website,
		verified,
		method: verified ? (row.method as VerificationMethod) : null,
		verifiedAt: verified ? row.verifiedAt : null,
		checkedAt: row.checkedAt,
	};
}

/** Looks for the token now. A failed check withdraws an earlier proof, as Google does. */
export async function verifySite(
	brandId: string,
	deps: VerificationDeps = {},
	now = new Date(),
): Promise<{ ok: true; method: VerificationMethod } | { ok: false; code: "not-found" | "no-website" }> {
	const state = await siteVerification(brandId);
	if (!state.domain) return { ok: false, code: "no-website" };
	const proof = await findProof(state.website, state.token, deps);
	await db
		.update(brandSiteVerifications)
		.set(
			proof
				? { domain: proof.domain, method: proof.method, verifiedAt: now, checkedAt: now }
				: { domain: null, method: null, verifiedAt: null, checkedAt: now },
		)
		.where(eq(brandSiteVerifications.brandId, brandId));
	return proof ? { ok: true, method: proof.method } : { ok: false, code: "not-found" };
}

export async function verifiedDomain(brandId: string): Promise<string | null> {
	const state = await siteVerification(brandId);
	return state.verified ? state.domain : null;
}

/** The domains the given brands have proven; a brand that proved nothing claims nothing. */
async function provenDomains(brandIds: string[]): Promise<string[]> {
	const domains = await Promise.all(brandIds.map(verifiedDomain));
	return domains.filter((domain): domain is string => domain !== null);
}

export async function searchConsoleRefusal(
	brandId: string,
	property: string,
	options: { checkElsewhere?: boolean } = {},
): Promise<OwnershipRefusal | null> {
	const domain = await verifiedDomain(brandId);
	if (!domain) return "unverified";
	if (!searchConsoleOnDomain(property, domain)) return "domain-mismatch";
	if (!options.checkElsewhere) return null;
	const { organizationId } = await brandRow(brandId);
	const others = await db
		.select({ brandId: brandSearchSettings.brandId })
		.from(brandSearchSettings)
		.innerJoin(brands, eq(brands.id, brandSearchSettings.brandId))
		.where(and(eq(brandSearchSettings.googleProperty, property), ne(brands.organizationId, organizationId)));
	const domains = await provenDomains(others.map((row) => row.brandId));
	return domains.some((other) => searchConsoleOnDomain(property, other)) ? "linked-elsewhere" : null;
}

/** `streamHosts` asks Google which sites the property measures; it runs only once the brand is verified. */
export async function ga4Refusal(
	brandId: string,
	property: string,
	streamHosts: () => Promise<string[]>,
	options: { checkElsewhere?: boolean } = {},
): Promise<OwnershipRefusal | null> {
	const domain = await verifiedDomain(brandId);
	if (!domain) return "unverified";
	const hosts = await streamHosts();
	if (!hosts.some((host) => hostInDomain(host, domain))) return "domain-mismatch";
	if (!options.checkElsewhere) return null;
	const { organizationId } = await brandRow(brandId);
	const others = await db
		.select({ brandId: aiCollectSettings.brandId })
		.from(aiCollectSettings)
		.innerJoin(brands, eq(brands.id, aiCollectSettings.brandId))
		.where(and(eq(aiCollectSettings.ga4Property, property), ne(brands.organizationId, organizationId)));
	const domains = await provenDomains(others.map((row) => row.brandId));
	return domains.some((other) => hosts.some((host) => hostInDomain(host, other))) ? "linked-elsewhere" : null;
}
