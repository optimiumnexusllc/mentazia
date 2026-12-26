/**
 * "Edge IA": the interceptor's state and setup, the AI version of the pages
 * (review, approval, removal), the installation test and what was served.
 * Members read; everything that changes what the site serves is for org admins.
 */

import { createServerFn } from "@tanstack/react-start";
import { tl } from "@workspace/i18n";
import { appUrl } from "@workspace/lib/apply";
import type { EdgeInstallTest, EdgePlatform } from "@workspace/lib/db/schema-edge";
import {
	addEdgePage,
	approveRevision,
	discoverEdgePages,
	EDGE_PLATFORMS,
	EDGE_REFRESH_QUEUE,
	type EdgeChannel,
	EdgeError,
	type EdgePageView,
	edgeChannel,
	edgePageDetail,
	edgeSite,
	edgeStats,
	type InterceptorFile,
	interceptorFiles,
	listEdgePages,
	MAX_EDGE_PAGES,
	type RevisionView,
	refreshEdgePage,
	rejectRevision,
	removeEdgePage,
	revealEdgeToken,
	rotateEdgeToken,
	type ServeStats,
	setUpEdge,
	testInstallation,
	updateEdgeSettings,
} from "@workspace/lib/edge";
import { verifiedDomain } from "@workspace/lib/search-engines/site-ownership";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import { getBoss } from "@/lib/boss-client";
import { takeManualSlot } from "@/lib/manual-slot";

export interface EdgeOverview {
	readonly canManage: boolean;
	readonly verified: boolean;
	readonly domain: string | null;
	readonly api: string;
	readonly channel: EdgeChannel;
	readonly site: {
		readonly tokenHint: string;
		readonly platform: EdgePlatform | null;
		readonly active: boolean;
		readonly markdownEnabled: boolean;
		readonly heartbeatAt: string | null;
		readonly heartbeatVersion: string | null;
		readonly heartbeatPlatform: string | null;
		readonly heartbeatSyncedAt: string | null;
		readonly lastTest: EdgeInstallTest | null;
	} | null;
	readonly maxPages: number;
}

const brandInput = z.object({ brandId: z.string().min(1) });
const pageInput = brandInput.extend({ pageId: z.string().uuid() });
const revisionInput = pageInput.extend({ revisionId: z.string().uuid() });
const platformInput = z.enum(EDGE_PLATFORMS as [EdgePlatform, ...EdgePlatform[]]);
const TEST_GAP_MS = 15_000;
const REFRESH_GAP_MS = 10_000;
const REFRESH_ALL_GAP_MS = 300_000;
const MS_PER_SECOND = 1000;
const DISCOVER_GAP_MS = 30_000;
const TOKEN_GAP_MS = 5_000;
const TOKEN_PLACEHOLDER = "VOTRE_JETON_DE_SITE";
const MAX_URL = 2_000;

const EDGE_MESSAGES: Record<EdgeError["code"], () => string> = {
	"not-found": () => tl("Page introuvable.", "Page not found."),
	unverified: () =>
		tl(
			"Vérifiez d’abord que le site vous appartient (Référencement → Connexions).",
			"First verify that you own the site (Search engines → Connections).",
		),
	"off-domain": () =>
		tl(
			"Cette adresse n’est pas sur le domaine vérifié de la marque.",
			"This address is not on the brand’s verified domain.",
		),
	"too-many-pages": () =>
		tl(
			`Au plus ${MAX_EDGE_PAGES} pages suivies : retirez-en une avant d’en ajouter.`,
			`At most ${MAX_EDGE_PAGES} followed pages: remove one before adding another.`,
		),
	unreachable: () =>
		tl("La page n’a pas répondu (ou pas avec le code 200).", "The page did not answer (or not with status 200)."),
	"not-html": () => tl("Cette adresse ne renvoie pas une page HTML.", "This address does not return an HTML page."),
	"too-little-text": () =>
		tl(
			"Trop peu de texte lisible sans JavaScript : la page est sans doute construite dans le navigateur. Mentazia n’invente rien, il n’y a donc pas de version IA à proposer.",
			"Too little text readable without JavaScript: the page is probably built in the browser. Mentazia invents nothing, so there is no AI version to propose.",
		),
	"too-complex": () =>
		tl(
			"Cette page est trop lourde ou son HTML trop imbriqué pour être lue sans risque : Mentazia l’ignore.",
			"This page is too large or its HTML too deeply nested to be read safely: Mentazia skips it.",
		),
	"no-site": () => tl("Mentazia Edge n’est pas encore configuré.", "Mentazia Edge is not set up yet."),
};

/** Edge errors in the customer's words; anything else as it is. */
async function friendly<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (error instanceof EdgeError) throw new Error(EDGE_MESSAGES[error.code]());
		throw error;
	}
}

function edgeApiUrl(): string {
	return `${appUrl()}/api/edge/v1`;
}

export const getEdgeOverviewFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<EdgeOverview> => {
		const session = await requireBrandSession(data.brandId);
		const [site, channel, domain, canManage] = await Promise.all([
			edgeSite(data.brandId),
			edgeChannel(data.brandId),
			verifiedDomain(data.brandId),
			canManageBrand(session.user.id, data.brandId),
		]);
		return {
			canManage,
			verified: Boolean(domain),
			domain,
			api: edgeApiUrl(),
			channel,
			maxPages: MAX_EDGE_PAGES,
			site: site
				? {
						tokenHint: site.tokenHint,
						platform: site.platform,
						active: site.active,
						markdownEnabled: site.markdownEnabled,
						heartbeatAt: site.heartbeatAt?.toISOString() ?? null,
						heartbeatVersion: site.heartbeatVersion,
						heartbeatPlatform: site.heartbeatPlatform,
						heartbeatSyncedAt: site.heartbeatSyncedAt?.toISOString() ?? null,
						lastTest: site.lastTest,
					}
				: null,
		};
	});

export const setUpEdgeFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<{ token: string | null }> => {
		const session = await requireBrandAdmin(data.brandId);
		const { token } = await setUpEdge(data.brandId, session.user.id);
		return { token };
	});

export const revealEdgeTokenFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<{ token: string }> => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`edge-token:${data.brandId}:${session.user.id}`, TOKEN_GAP_MS);
		return { token: await friendly(() => revealEdgeToken(data.brandId, session.user.id)) };
	});

export const rotateEdgeTokenFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<{ token: string }> => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`edge-rotate:${data.brandId}`, TOKEN_GAP_MS);
		return { token: await friendly(() => rotateEdgeToken(data.brandId, session.user.id)) };
	});

export const updateEdgeSettingsFn = createServerFn({ method: "POST" })
	.validator(
		brandInput.extend({
			platform: platformInput.optional(),
			active: z.boolean().optional(),
			markdownEnabled: z.boolean().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		const { brandId, ...settings } = data;
		await friendly(() => updateEdgeSettings(brandId, session.user.id, settings));
		return { ok: true };
	});

/** The files to paste; web server configs and the sync script carry the token, so only admins get it written in. */
export const getInterceptorFn = createServerFn({ method: "GET" })
	.validator(brandInput.extend({ platform: platformInput }))
	.handler(async ({ data }): Promise<InterceptorFile[]> => {
		const session = await requireBrandSession(data.brandId);
		const admin = await canManageBrand(session.user.id, data.brandId);
		const site = await edgeSite(data.brandId);
		const token = admin && site ? await revealEdgeToken(data.brandId, session.user.id).catch(() => null) : null;
		return interceptorFiles(data.platform, { api: edgeApiUrl(), token: token ?? TOKEN_PLACEHOLDER });
	});

export const testEdgeInstallationFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<EdgeInstallTest> => {
		await requireBrandWrite(data.brandId);
		takeManualSlot(`edge-test:${data.brandId}`, TEST_GAP_MS);
		return friendly(async () => {
			if (!(await edgeSite(data.brandId))) throw new EdgeError("no-site");
			return testInstallation(data.brandId);
		});
	});

export const listEdgePagesFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<EdgePageView[]> => {
		await requireBrandSession(data.brandId);
		return listEdgePages(data.brandId);
	});

export const getEdgePageFn = createServerFn({ method: "GET" })
	.validator(pageInput)
	.handler(
		async ({ data }): Promise<{ page: EdgePageView; live: RevisionView | null; latest: RevisionView | null }> => {
			await requireBrandSession(data.brandId);
			return friendly(() => edgePageDetail(data.brandId, data.pageId));
		},
	);

export const discoverEdgePagesFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<{ added: number }> => {
		const session = await requireBrandAdmin(data.brandId);
		takeManualSlot(`edge-discover:${data.brandId}`, DISCOVER_GAP_MS);
		return friendly(() => discoverEdgePages(data.brandId, session.user.id));
	});

export const addEdgePageFn = createServerFn({ method: "POST" })
	.validator(brandInput.extend({ url: z.string().url().max(MAX_URL) }))
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		const page = await friendly(() => addEdgePage(data.brandId, data.url, session.user.id));
		return { id: page.id };
	});

export const refreshEdgePageFn = createServerFn({ method: "POST" })
	.validator(pageInput)
	.handler(async ({ data }): Promise<{ outcome: "new-revision" | "unchanged" }> => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`edge-refresh:${data.pageId}`, REFRESH_GAP_MS);
		return { outcome: await friendly(() => refreshEdgePage(data.brandId, data.pageId)) };
	});

/**
 * The queue is `standard`, where a singleton key alone dedupes nothing: the window makes one refresh per brand
 * per gap hold across restarts and web instances, which the in-memory slot does not.
 */
export function edgeRefreshSendOptions(brandId: string) {
	return { singletonKey: brandId, singletonSeconds: REFRESH_ALL_GAP_MS / MS_PER_SECOND };
}

/** Every page, in the background: new versions appear for review as they are read. */
export const refreshAllEdgePagesFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }) => {
		await requireBrandAdmin(data.brandId);
		takeManualSlot(`edge-refresh-all:${data.brandId}`, REFRESH_ALL_GAP_MS);
		const boss = await getBoss();
		await boss.send(
			EDGE_REFRESH_QUEUE,
			{ brandId: data.brandId, source: "manual" },
			edgeRefreshSendOptions(data.brandId),
		);
		return { queued: true };
	});

export const approveEdgeRevisionFn = createServerFn({ method: "POST" })
	.validator(revisionInput)
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		await friendly(() => approveRevision(data.brandId, data.pageId, data.revisionId, session.user.id));
		return { ok: true };
	});

export const rejectEdgeRevisionFn = createServerFn({ method: "POST" })
	.validator(revisionInput)
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		await friendly(() => rejectRevision(data.brandId, data.pageId, data.revisionId, session.user.id));
		return { ok: true };
	});

export const removeEdgePageFn = createServerFn({ method: "POST" })
	.validator(pageInput)
	.handler(async ({ data }) => {
		const session = await requireBrandAdmin(data.brandId);
		await friendly(() => removeEdgePage(data.brandId, data.pageId, session.user.id));
		return { ok: true };
	});

export const getEdgeStatsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<ServeStats> => {
		await requireBrandSession(data.brandId);
		return edgeStats(data.brandId);
	});
