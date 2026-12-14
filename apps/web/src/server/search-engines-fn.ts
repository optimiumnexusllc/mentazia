/**
 * The brand's "Search engines" page: IndexNow, Google Search Console and Bing
 * Webmaster Tools. Members can sync; linking an engine is for org admins, and a
 * Search Console property must be on the site the brand proved it controls. The
 * Bing API key is stored encrypted and never sent back to the browser.
 */

import { createServerFn } from "@tanstack/react-start";
import { getLocale, tl } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { brandSearchSettings, brands } from "@workspace/lib/db/schema";
import { SEALED } from "@workspace/lib/sealed-contexts";
import {
	bingSites,
	generateIndexNowKey,
	keyFileUrl,
	matchBingSite,
	normalizeProperty,
	propertyAccess,
} from "@workspace/lib/search-engines";
import { syncCoverage } from "@workspace/lib/search-engines/coverage-sync";
import { searchConsoleRefusal } from "@workspace/lib/search-engines/site-ownership";
import {
	type BingSnapshot,
	type GoogleSnapshot,
	googleServiceAccount,
	latestSnapshot,
	runIndexNow,
	searchSettings,
	syncBing,
	syncGoogle,
} from "@workspace/lib/search-engines/sync";
import { maskSecret, openSecret, sealSecret } from "@workspace/lib/secret-box";
import { normalizeAuditUrl } from "@workspace/lib/site-audit";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";

const brandInput = z.object({ brandId: z.string() });

function locale(): "fr" | "en" {
	return getLocale() === "en" ? "en" : "fr";
}

async function save(brandId: string, values: Partial<typeof brandSearchSettings.$inferInsert>): Promise<void> {
	await db
		.insert(brandSearchSettings)
		.values({ brandId, ...values })
		.onConflictDoUpdate({ target: brandSearchSettings.brandId, set: { ...values, updatedAt: new Date() } });
}

async function website(brandId: string): Promise<string> {
	const [brand] = await db.select({ website: brands.website }).from(brands).where(eq(brands.id, brandId)).limit(1);
	return brand ? normalizeAuditUrl(brand.website).toString() : "";
}

export interface SearchEnginesView {
	website: string;
	/** Org admins link and unlink engines; other members see and sync them. */
	canManage: boolean;
	pageSpeedConfigured: boolean;
	indexnow: {
		key: string | null;
		keyFileUrl: string | null;
		enabled: boolean;
		host: string | null;
		verifiedAt: string | null;
		lastAt: string | null;
		lastOutcome: string | null;
		lastCount: number;
	};
	google: {
		/** The address customers add to their Search Console property; null when the server has no service account. */
		serviceAccount: string | null;
		property: string | null;
		status: string | null;
		error: string | null;
		checkedAt: string | null;
		snapshot: (GoogleSnapshot & { fetchedAt: string }) | null;
	};
	bing: {
		keyHint: string | null;
		siteUrl: string | null;
		status: string | null;
		error: string | null;
		checkedAt: string | null;
		snapshot: (BingSnapshot & { fetchedAt: string }) | null;
	};
}

const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;

/** Codes under which Search Console figures stay stored but are not shown until the site is verified. */
const HIDDEN_UNTIL_VERIFIED = new Set(["unverified", "domain-mismatch"]);

type Settings = Awaited<ReturnType<typeof searchSettings>>;

function indexNowView(settings: Settings, site: string): SearchEnginesView["indexnow"] {
	const host = settings?.indexnowHost ?? (site ? new URL(site).hostname : null);
	const key = settings?.indexnowKey ?? null;
	return {
		key,
		keyFileUrl: key && host ? keyFileUrl(`https://${host}/`, key) : null,
		enabled: settings?.indexnowEnabled ?? false,
		host,
		verifiedAt: iso(settings?.indexnowVerifiedAt),
		lastAt: iso(settings?.indexnowLastAt),
		lastOutcome: settings?.indexnowLastOutcome ?? null,
		lastCount: settings?.indexnowLastCount ?? 0,
	};
}

function googleView(
	settings: Settings,
	snapshot: Awaited<ReturnType<typeof latestSnapshot<GoogleSnapshot>>>,
): SearchEnginesView["google"] {
	return {
		serviceAccount: googleServiceAccount()?.clientEmail ?? null,
		property: settings?.googleProperty ?? null,
		status: settings?.googleStatus ?? null,
		error: settings?.googleError ?? null,
		checkedAt: iso(settings?.googleCheckedAt),
		snapshot:
			snapshot && settings?.googleProperty && !HIDDEN_UNTIL_VERIFIED.has(settings.googleError ?? "")
				? { ...snapshot.data, fetchedAt: snapshot.fetchedAt.toISOString() }
				: null,
	};
}

function bingKeyHint(sealed: string | null | undefined): string | null {
	if (!sealed) return null;
	const key = openSecret(sealed, SEALED.bingApiKey);
	return key ? maskSecret(key) : "••••";
}

function bingView(
	settings: Settings,
	snapshot: Awaited<ReturnType<typeof latestSnapshot<BingSnapshot>>>,
): SearchEnginesView["bing"] {
	return {
		keyHint: bingKeyHint(settings?.bingApiKey),
		siteUrl: settings?.bingSiteUrl ?? null,
		status: settings?.bingStatus ?? null,
		error: settings?.bingError ?? null,
		checkedAt: iso(settings?.bingCheckedAt),
		snapshot:
			snapshot && settings?.bingApiKey ? { ...snapshot.data, fetchedAt: snapshot.fetchedAt.toISOString() } : null,
	};
}

export const getSearchEnginesFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<SearchEnginesView> => {
		const session = await requireBrandSession(data.brandId);
		const [settings, google, bing, site, canManage] = await Promise.all([
			searchSettings(data.brandId),
			latestSnapshot<GoogleSnapshot>(data.brandId, "google"),
			latestSnapshot<BingSnapshot>(data.brandId, "bing"),
			website(data.brandId),
			canManageBrand(session.user.id, data.brandId),
		]);
		return {
			website: site,
			canManage,
			pageSpeedConfigured: Boolean(process.env.PAGESPEED_API_KEY),
			indexnow: indexNowView(settings, site),
			google: googleView(settings, google),
			bing: bingView(settings, bing),
		};
	});

// ── IndexNow ───────────────────────────────────────────────────────────────

export const setupIndexNowFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), enabled: z.boolean() }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		const current = await searchSettings(data.brandId);
		await save(data.brandId, {
			indexnowKey: current?.indexnowKey ?? generateIndexNowKey(),
			indexnowEnabled: data.enabled,
		});
		return { ok: true };
	});

export const runIndexNowFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), all: z.boolean().default(false) }))
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`indexnow:${data.brandId}`);
		return runIndexNow(data.brandId, { all: data.all });
	});

// ── Google Search Console ──────────────────────────────────────────────────

export const connectGoogleFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), property: z.string().max(300) }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		const account = googleServiceAccount();
		if (!account) {
			throw new Error(
				tl(
					"La connexion Search Console n’est pas configurée sur ce serveur.",
					"Search Console is not set up on this server.",
				),
			);
		}
		const property = normalizeProperty(data.property);
		if (!property) {
			throw new Error(
				tl(
					"Saisissez la propriété comme dans Search Console : sc-domain:exemple.com ou https://www.exemple.com/",
					"Enter the property as Search Console shows it: sc-domain:example.com or https://www.example.com/",
				),
			);
		}
		takeManualSlot(`google:${data.brandId}`);
		// Refused properties are not saved: nothing is read from them, not even once.
		const refusal = await searchConsoleRefusal(data.brandId, property, { checkElsewhere: true });
		if (refusal) return { ok: false, code: refusal };
		try {
			await propertyAccess(account, property);
		} catch {
			await save(data.brandId, {
				googleProperty: property,
				googleStatus: "error",
				googleError: "no-access",
				googleCheckedAt: new Date(),
			});
			return { ok: false, code: "no-access" };
		}
		await save(data.brandId, { googleProperty: property, googleStatus: "ok", googleError: null });
		const result = await syncGoogle(data.brandId);
		// A first look at coverage right away; the nightly run takes it from there.
		if (result.ok)
			await syncCoverage(data.brandId, { locale: locale(), inspections: 20, bingChecks: 0 }).catch(() => null);
		return result;
	});

export const syncGoogleFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`google:${data.brandId}`);
		return syncGoogle(data.brandId);
	});

// ── Bing Webmaster Tools ───────────────────────────────────────────────────

export const connectBingFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			apiKey: z.string().trim().max(200).default(""),
			siteUrl: z.string().max(300).default(""),
		}),
	)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`bing:${data.brandId}`);
		const current = await searchSettings(data.brandId);
		// An empty field keeps the saved key, so the key never has to come back to the browser.
		const apiKey = data.apiKey || (current?.bingApiKey ? openSecret(current.bingApiKey, SEALED.bingApiKey) : null);
		if (!apiKey || !/^[A-Za-z0-9]{16,64}$/.test(apiKey)) {
			throw new Error(
				tl(
					"Collez la clé API de Bing Webmaster Tools (Paramètres → Accès API).",
					"Paste the Bing Webmaster Tools API key (Settings → API access).",
				),
			);
		}
		let sites: Awaited<ReturnType<typeof bingSites>>;
		try {
			sites = await bingSites(apiKey);
		} catch {
			return { ok: false, code: "no-access" };
		}
		const siteUrl = matchBingSite(sites, data.siteUrl || (await website(data.brandId)));
		if (!siteUrl) {
			await save(data.brandId, {
				bingApiKey: sealSecret(apiKey, SEALED.bingApiKey),
				bingSiteUrl: null,
				bingStatus: "error",
				bingError: "no-site",
			});
			return { ok: false, code: "no-site", sites: sites.filter((site) => site.verified).map((site) => site.url) };
		}
		await save(data.brandId, {
			bingApiKey: sealSecret(apiKey, SEALED.bingApiKey),
			bingSiteUrl: siteUrl,
			bingStatus: "ok",
			bingError: null,
		});
		const result = await syncBing(data.brandId);
		if (result.ok)
			await syncCoverage(data.brandId, { locale: locale(), inspections: 0, bingChecks: 20 }).catch(() => null);
		return result;
	});

export const syncBingFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`bing:${data.brandId}`);
		return syncBing(data.brandId);
	});

export const disconnectSearchEngineFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), engine: z.enum(["google", "bing", "indexnow"]) }))
	.handler(async ({ data }) => {
		await (data.engine === "indexnow" ? requireBrandWrite : requireBrandAdmin)(data.brandId);
		const reset = {
			google: { googleProperty: null, googleStatus: null, googleError: null, googleCheckedAt: null },
			bing: { bingApiKey: null, bingSiteUrl: null, bingStatus: null, bingError: null, bingCheckedAt: null },
			indexnow: { indexnowEnabled: false, indexnowCursor: null, indexnowLastOutcome: null, indexnowVerifiedAt: null },
		}[data.engine];
		await save(data.brandId, reset);
		return { ok: true };
	});
