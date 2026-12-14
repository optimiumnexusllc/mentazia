/**
 * Server functions of the "Prêt pour les agents IA", "Flux produits" and "Brand MCP" tabs.
 * Members can read and test; changing what is published, or its address, takes a brand admin.
 */

import { createServerFn } from "@tanstack/react-start";
import { tl } from "@workspace/i18n";
import {
	BRAND_TOOLS,
	type FeedIssue,
	type FeedItem,
	handleBrandMcp,
	type JourneyReport,
	type ReadinessResult,
} from "@workspace/lib/agentic";
import type { RecommendedFeedProduct } from "@workspace/lib/agentic/store";
import type { AgentProfile, FeedRefreshStats } from "@workspace/lib/db/schema-agentic";
import { z } from "zod";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { takeManualSlot } from "@/lib/manual-slot";

const AUDIT_GAP_MS = 60_000;
const REFRESH_GAP_MS = 2 * 60_000;
const MAX_CSV_CHARS = 2_000_000;
const PAGE_ROWS = 300;
const RECOMMENDED_DAYS = 30;
const SAMPLE_PAGES = 3;
// Web schemes only: matches "https", rejects "javascript" or "ftp".
const WEB_PROTOCOL = /^https?$/;
// A two-letter country code: matches "SN", rejects "SEN".
const COUNTRY_CODE = /^[A-Z]{2}$/;
// A three-letter currency code: matches "XOF", rejects "FCFA".
const CURRENCY_CODE = /^[A-Z]{3}$/;
// A feed money value: matches "2000 XOF" or "4.90 EUR", rejects "4,90 €".
const MONEY = /^\d+(\.\d+)? [A-Z]{3}$/;

export interface AgentsPageData {
	brandName: string;
	website: string;
	isAdmin: boolean;
	feed: {
		enabled: boolean;
		source: string;
		sourceUrl: string;
		sellerName: string;
		storeCountry: string;
		targetCountries: string[];
		currency: string;
		shippingPrice: string;
		acceptsReturns: boolean | null;
		returnDays: number | null;
		returnPolicyUrl: string;
		privacyUrl: string;
		termsUrl: string;
		refreshedAt: string | null;
		error: string | null;
		stats: FeedRefreshStats | null;
		urls: Record<"json" | "jsonl" | "tsv" | "xml", string>;
	};
	rows: Array<{ itemId: string; item: FeedItem; issues: FeedIssue[]; valid: boolean }>;
	recommended: RecommendedFeedProduct[];
	mcp: {
		enabled: boolean;
		profile: AgentProfile;
		endpoint: string;
		cardUrl: string;
		askUrl: string;
		catalogJson: string;
		llmsLine: string;
		tools: Array<{ name: string; title: string; description: string }>;
	};
	readiness: { result: ReadinessResult; createdAt: string } | null;
	journey: { result: JourneyReport; createdAt: string } | null;
}

async function isBrandAdmin(brandId: string): Promise<boolean> {
	try {
		await requireBrandAdmin(brandId);
		return true;
	} catch {
		return false;
	}
}

/** The page's tokens and settings do not exist until someone who may write sets them up. */
export interface AgentsPageSetup {
	needsSetup: true;
	canSetUp: boolean;
}

async function canWriteBrand(brandId: string): Promise<boolean> {
	try {
		await requireBrandWrite(brandId);
		return true;
	} catch {
		return false;
	}
}

export const setUpAgentsFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string() }))
	.handler(async ({ data }): Promise<{ ok: true }> => {
		await requireBrandWrite(data.brandId);
		const store = await import("@workspace/lib/agentic/store");
		await store.ensureAgentSettings(data.brandId);
		return { ok: true };
	});

export const getAgentsPageFn = createServerFn({ method: "GET" })
	.validator(z.object({ brandId: z.string() }))
	.handler(async ({ data }): Promise<AgentsPageData | AgentsPageSetup> => {
		await requireBrandSession(data.brandId);
		const store = await import("@workspace/lib/agentic/store");
		const settings = await store.readAgentSettings(data.brandId);
		if (!settings) return { needsSetup: true, canSetUp: await canWriteBrand(data.brandId) };
		const { announcement, feedUrl } = await import("@/server/agentic");
		const { EMPTY_PROFILE } = await import("@workspace/lib/agentic");
		const [knowledge, rows, recommended, readiness, journey, admin] = await Promise.all([
			store.loadBrandKnowledge(data.brandId),
			store.listFeedRows(data.brandId, { limit: PAGE_ROWS }),
			store.recommendedFeedProducts(data.brandId, RECOMMENDED_DAYS),
			store.latestAgentReport<ReadinessResult>(data.brandId, "readiness"),
			store.latestAgentReport<JourneyReport>(data.brandId, "journey"),
			isBrandAdmin(data.brandId),
		]);
		const announced = announcement(settings.mcpToken, knowledge.brand.name, knowledge.brand.website);
		return {
			brandName: knowledge.brand.name,
			website: knowledge.brand.website,
			isAdmin: admin,
			feed: {
				enabled: settings.feedEnabled,
				source: settings.feedSource,
				sourceUrl: settings.feedSourceUrl,
				sellerName: settings.sellerName,
				storeCountry: settings.storeCountry,
				targetCountries: settings.targetCountries,
				currency: settings.defaultCurrency,
				shippingPrice: settings.shippingPrice,
				acceptsReturns: settings.acceptsReturns,
				returnDays: settings.returnDays,
				returnPolicyUrl: settings.returnPolicyUrl,
				privacyUrl: settings.privacyUrl,
				termsUrl: settings.termsUrl,
				refreshedAt: settings.feedRefreshedAt?.toISOString() ?? null,
				error: settings.feedError,
				stats: settings.feedStats ?? null,
				urls: {
					json: feedUrl(settings.feedToken, "json"),
					jsonl: feedUrl(settings.feedToken, "jsonl"),
					tsv: feedUrl(settings.feedToken, "tsv"),
					xml: feedUrl(settings.feedToken, "xml"),
				},
			},
			rows,
			recommended,
			mcp: {
				enabled: settings.mcpEnabled,
				profile: { ...EMPTY_PROFILE, ...(settings.profile ?? {}) },
				endpoint: announced.endpoint,
				cardUrl: announced.cardUrl,
				askUrl: announced.askUrl,
				catalogJson: JSON.stringify(announced.catalog, null, 2),
				llmsLine: announced.llmsLine,
				tools: BRAND_TOOLS.map(({ name, title, description }) => ({ name, title, description })),
			},
			readiness,
			journey,
		};
	});

function auditError(error: unknown): never {
	if (error instanceof Error && error.constructor.name === "UnsafeUrlError") {
		throw new Error(
			tl(
				"Cette adresse ne peut pas être auditée. Vérifiez le site de la marque dans ses réglages.",
				"This address can’t be audited. Check the brand’s website in its settings.",
			),
		);
	}
	throw error;
}

export const runReadinessFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string() }))
	.handler(async ({ data }): Promise<ReadinessResult> => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`agent-readiness:${data.brandId}`, AUDIT_GAP_MS);
		const store = await import("@workspace/lib/agentic/store");
		const { auditAgentReadiness } = await import("@workspace/lib/agentic");
		const settings = await store.ensureAgentSettings(data.brandId);
		const knowledge = await store.loadBrandKnowledge(data.brandId);
		const rows = settings.feedEnabled || settings.feedStats ? await store.listFeedRows(data.brandId) : [];
		const feed =
			rows.length > 0
				? {
						total: rows.length,
						valid: rows.filter((row) => row.valid).length,
						sampleUrls: rows.slice(0, SAMPLE_PAGES).map((row) => row.item.url),
					}
				: null;
		const result = await auditAgentReadiness({
			website: knowledge.brand.website,
			feed,
			hostedMcp: settings.mcpEnabled,
		}).catch(auditError);
		await store.saveAgentReport(data.brandId, "readiness", result.score, result);
		return result;
	});

export const runJourneyFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), query: z.string().trim().min(2).max(120) }))
	.handler(async ({ data }): Promise<JourneyReport> => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`agent-journey:${data.brandId}`, AUDIT_GAP_MS);
		const store = await import("@workspace/lib/agentic/store");
		const { simulateAgentJourney } = await import("@workspace/lib/agentic");
		const knowledge = await store.loadBrandKnowledge(data.brandId);
		const report = await simulateAgentJourney({
			website: knowledge.brand.website,
			query: data.query,
			catalog: knowledge.products.map((item) => ({ title: item.title, url: item.url })),
		}).catch(auditError);
		await store.saveAgentReport(data.brandId, "journey", report.score, report);
		return report;
	});

const httpUrl = z.union([z.literal(""), z.url({ protocol: WEB_PROTOCOL }).max(500)]);
const country = z.string().trim().toUpperCase().regex(COUNTRY_CODE);

const feedSettingsSchema = z.object({
	brandId: z.string(),
	enabled: z.boolean(),
	source: z.enum(["auto", "shopify", "woocommerce", "jsonld", "csv"]),
	sourceUrl: httpUrl,
	sellerName: z.string().trim().max(120),
	storeCountry: z.union([z.literal(""), country]),
	targetCountries: z.array(country).max(30),
	currency: z.string().trim().toUpperCase().regex(CURRENCY_CODE),
	shippingPrice: z.union([z.literal(""), z.string().regex(MONEY)]),
	acceptsReturns: z.boolean().nullable(),
	returnDays: z.number().int().min(1).max(365).nullable(),
	returnPolicyUrl: httpUrl,
	privacyUrl: httpUrl,
	termsUrl: httpUrl,
});

export const saveFeedSettingsFn = createServerFn({ method: "POST" })
	.validator(feedSettingsSchema)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		const { updateAgentSettings } = await import("@workspace/lib/agentic/store");
		const { forgetBrandKnowledge } = await import("@/server/agentic");
		const { brandId, enabled, source, currency, ...rest } = data;
		await updateAgentSettings(brandId, {
			...rest,
			feedEnabled: enabled,
			feedSource: source,
			defaultCurrency: currency,
			feedSourceUrl: data.sourceUrl,
		});
		forgetBrandKnowledge(brandId);
		return { ok: true };
	});

export const refreshFeedFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), csv: z.string().max(MAX_CSV_CHARS).optional() }))
	.handler(async ({ data }): Promise<FeedRefreshStats> => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`agent-feed:${data.brandId}`, REFRESH_GAP_MS);
		const { refreshBrandFeed } = await import("@workspace/lib/agentic/store");
		const { forgetBrandKnowledge } = await import("@/server/agentic");
		try {
			const stats = await refreshBrandFeed(data.brandId, { csv: data.csv });
			forgetBrandKnowledge(data.brandId);
			return stats;
		} catch (error) {
			const message = error instanceof Error ? error.message : "";
			if (message.startsWith("no-products")) {
				throw new Error(
					tl(
						"Aucun produit trouvé à cette source. Vérifiez l’adresse de la boutique ou choisissez une autre source.",
						"No products found at this source. Check the shop address or pick another source.",
					),
				);
			}
			auditError(error);
		}
	});

const text = (max: number) => z.string().trim().max(max);

const profileSchema = z.object({
	summary: text(600),
	email: z.union([z.literal(""), z.email().max(254)]),
	phone: text(40),
	faq: z.array(z.object({ question: text(300).min(1), answer: text(2000).min(1) })).max(50),
	locations: z
		.array(z.object({ name: text(120).min(1), address: text(300), hours: text(300), phone: text(40), url: httpUrl }))
		.max(50),
	links: z.array(z.object({ label: text(80).min(1), url: z.url({ protocol: WEB_PROTOCOL }).max(500) })).max(20),
});

export const saveMcpSettingsFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), enabled: z.boolean(), profile: profileSchema }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		const { updateAgentSettings } = await import("@workspace/lib/agentic/store");
		const { forgetBrandKnowledge } = await import("@/server/agentic");
		await updateAgentSettings(data.brandId, { mcpEnabled: data.enabled, profile: data.profile });
		forgetBrandKnowledge(data.brandId);
		return { ok: true };
	});

export const rotateAgentTokenFn = createServerFn({ method: "POST" })
	.validator(z.object({ brandId: z.string(), kind: z.enum(["feed", "mcp"]) }))
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		const { rotateAgentToken } = await import("@workspace/lib/agentic/store");
		await rotateAgentToken(data.brandId, data.kind);
		return { ok: true };
	});

export interface McpTestResult {
	question: string;
	request: string;
	response: string;
	isError: boolean;
}

/** Asks the brand's MCP a question in-process, through the same protocol code an agent reaches. */
export const testBrandMcpFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			brandId: z.string(),
			tool: z.enum(["answer_question", "search_products", "get_brand_profile", "list_locations"]),
			question: z.string().trim().max(300),
		}),
	)
	.handler(async ({ data }): Promise<McpTestResult> => {
		await requireBrandWrite(data.brandId);
		const { loadBrandKnowledge } = await import("@workspace/lib/agentic/store");
		const { MCP_SERVER_VERSION } = await import("@/server/agentic");
		const args = data.tool === "get_brand_profile" ? {} : { query: data.question };
		const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: data.tool, arguments: args } };
		const reply = await handleBrandMcp(request, new Headers(), () => loadBrandKnowledge(data.brandId), {
			name: "mentazia-brand-mcp",
			title: "Preview",
			version: MCP_SERVER_VERSION,
		});
		const body = reply.body as { result?: { isError?: boolean }; error?: unknown };
		return {
			question: data.question,
			request: JSON.stringify(request, null, 2),
			response: JSON.stringify(reply.body, null, 2),
			isError: Boolean(body.error || body.result?.isError),
		};
	});
