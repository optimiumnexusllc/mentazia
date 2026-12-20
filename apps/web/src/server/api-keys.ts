/**
 * The only way to mint a key; the plugin's HTTP endpoints are blocked. This is
 * where the brand narrowing, which lives in client-writable `metadata`, is
 * checked against the organization's own brands.
 */

import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { API_KEY_PREFIX } from "@workspace/config/constants";
import { isOrgAdminRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { brands } from "@workspace/lib/db/schema";
import {
	API_KEY_EXPIRY_DAYS,
	DEFAULT_API_KEY_EXPIRY_DAYS,
	type KeyOwner,
	listKeyOwners,
	markKeyRevoked,
	recordApiKeyOwner,
} from "@workspace/lib/security/api-key-owners";
import { recordSecurityEvent } from "@workspace/lib/security/audit";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { type ApiScope, permissionsToScopes, scopesToPermissions } from "@/lib/api/scopes";
import { readBrandRestriction } from "@/lib/auth/api-auth";
import { requireAuthSession, requireOrganization } from "@/lib/auth/helpers";
import { auth } from "@/lib/auth/server";
import { nameText } from "@/lib/input-limits";

const DAY_SECONDS = 86_400;

/** The two ways a key is issued. Write carries read with it, so there is no
 * write-only key to end up holding by accident. */
const ACCESS_SCOPES = {
	read: ["read"],
	write: ["read", "write"],
} as const satisfies Record<string, readonly ApiScope[]>;

export type ApiKeyAccess = keyof typeof ACCESS_SCOPES;

export interface ApiKeySummary {
	id: string;
	name: string | null;
	start: string | null;
	scopes: ApiScope[];
	brandIds: string[] | null;
	enabled: boolean;
	createdAt: string | null;
	lastUsedAt: string | null;
	expiresAt: string | null;
	/** Null when the key predates issuer tracking. */
	createdBy: string | null;
	/** Issued before issuers were recorded: an admin should replace it. */
	needsReview: boolean;
	revokedReason: string | null;
}

export type ApiKeysPageData = {
	organization: { id: string; name: string; role: string };
	canManage: boolean;
	keys: ApiKeySummary[];
	brands: { id: string; name: string }[];
	expiryOptions: readonly number[];
	defaultExpiryDays: number;
};

function toDate(value: unknown): string | null {
	if (value instanceof Date) return value.toISOString();
	if (typeof value === "string" || typeof value === "number") {
		const date = new Date(value);
		return Number.isNaN(date.getTime()) ? null : date.toISOString();
	}
	return null;
}

type StoredApiKey = Awaited<ReturnType<typeof auth.api.listApiKeys>>["apiKeys"][number];

function summarize(key: StoredApiKey, owner: KeyOwner | undefined): ApiKeySummary {
	return {
		id: key.id,
		name: key.name ?? null,
		start: key.start ?? null,
		scopes: permissionsToScopes(key.permissions),
		brandIds: readBrandRestriction(key.metadata),
		enabled: key.enabled !== false,
		createdAt: toDate(key.createdAt),
		lastUsedAt: toDate(key.lastRequest),
		expiresAt: toDate(key.expiresAt),
		createdBy: owner?.createdByEmail ?? null,
		needsReview: owner ? owner.needsReview : true,
		revokedReason: owner?.revokedReason ?? null,
	};
}

async function requireKeyAccess(organizationId: string) {
	const session = await requireAuthSession();
	const org = await requireOrganization(session.user.id, organizationId);
	return { session, org, canManage: isOrgAdminRole(org.role) };
}

function requireManager(canManage: boolean): void {
	if (!canManage) throw new Error("Only organization admins can manage API keys");
}

export const listApiKeysFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId: z.string() }))
	.handler(async ({ data }): Promise<ApiKeysPageData> => {
		const { org, canManage } = await requireKeyAccess(data.organizationId);

		const [keys, owners, organizationBrands] = await Promise.all([
			auth.api.listApiKeys({ query: { organizationId: org.id }, headers: getRequestHeaders() }),
			listKeyOwners(org.id),
			db
				.select({ id: brands.id, name: brands.name })
				.from(brands)
				.where(eq(brands.organizationId, org.id))
				.orderBy(brands.name),
		]);

		return {
			organization: org,
			canManage,
			keys: keys.apiKeys.map((key) => summarize(key, owners.get(key.id))),
			brands: organizationBrands,
			expiryOptions: API_KEY_EXPIRY_DAYS,
			defaultExpiryDays: DEFAULT_API_KEY_EXPIRY_DAYS,
		};
	});

const createInput = z.object({
	organizationId: z.string(),
	name: nameText().trim().min(1, "Donnez un nom à la clé"),
	access: z.enum(["read", "write"]),
	/** Null is every brand; `[]` is rejected rather than read as "all", which is
	 * the reading that fails open. */
	brandIds: z
		.array(z.string())
		.min(1, "Choisissez au moins une marque, ou laissez la clé sans restriction")
		.nullable()
		.default(null),
	/** Every key expires; a year unless the admin picks a shorter life. */
	expiresInDays: z
		.number()
		.int()
		.refine((days) => (API_KEY_EXPIRY_DAYS as readonly number[]).includes(days), "Unsupported expiry")
		.default(DEFAULT_API_KEY_EXPIRY_DAYS),
});

export const createApiKeyFn = createServerFn({ method: "POST" })
	.validator(createInput)
	.handler(async ({ data }): Promise<{ key: string; summary: ApiKeySummary }> => {
		const { session, org, canManage } = await requireKeyAccess(data.organizationId);
		requireManager(canManage);

		if (data.brandIds) {
			const owned = new Set(
				(await db.select({ id: brands.id }).from(brands).where(eq(brands.organizationId, org.id))).map((row) => row.id),
			);
			const stray = data.brandIds.find((id) => !owned.has(id));
			if (stray)
				throw new Error(
					tl(
						`« ${stray} » n’est pas une marque de cette organisation`,
						`"${stray}" is not a brand in this organization`,
					),
				);
		}

		// No `headers`: the plugin refuses to set `permissions` for a request
		// carrying them, which is what stops a browser minting a scoped key.
		const created = await auth.api.createApiKey({
			body: {
				name: data.name,
				organizationId: org.id,
				userId: session.user.id,
				prefix: API_KEY_PREFIX,
				permissions: scopesToPermissions(ACCESS_SCOPES[data.access]),
				// Absent, not empty: "every brand" is the absence of a narrowing.
				metadata: data.brandIds ? { brandIds: data.brandIds } : {},
				expiresIn: data.expiresInDays * DAY_SECONDS,
			},
		});
		await recordApiKeyOwner({
			keyId: created.id,
			organizationId: org.id,
			userId: session.user.id,
			email: session.user.email ?? null,
		});
		await recordSecurityEvent({
			action: "api_key.created",
			actorUserId: session.user.id,
			actorEmail: session.user.email,
			organizationId: org.id,
			targetType: "api_key",
			targetId: created.id,
			targetLabel: data.name,
			details: {
				access: data.access,
				brands: data.brandIds ?? ["*"],
				expiresInDays: data.expiresInDays,
			},
		});

		const owner: KeyOwner = {
			keyId: created.id,
			organizationId: org.id,
			createdByUserId: session.user.id,
			createdByEmail: session.user.email ?? null,
			needsReview: false,
			revokedAt: null,
			revokedReason: null,
		};
		return { key: created.key, summary: summarize(created, owner) };
	});

export const revokeApiKeyFn = createServerFn({ method: "POST" })
	.validator(z.object({ organizationId: z.string(), keyId: z.string() }))
	.handler(async ({ data }): Promise<{ revoked: true }> => {
		const { session, org, canManage } = await requireKeyAccess(data.organizationId);
		requireManager(canManage);

		// The id arrives from the browser and the plugin's delete trusts it.
		const keys = await auth.api.listApiKeys({
			query: { organizationId: org.id },
			headers: getRequestHeaders(),
		});
		if (!keys.apiKeys.some((key) => key.id === data.keyId)) {
			throw new Error("API key not found in this organization");
		}

		// Disabled rather than deleted: it stops authenticating immediately either
		// way, and the row survives so the page can say the key existed.
		await auth.api.updateApiKey({ body: { keyId: data.keyId, enabled: false }, headers: getRequestHeaders() });
		await markKeyRevoked(data.keyId);
		await recordSecurityEvent({
			action: "api_key.revoked",
			actorUserId: session.user.id,
			actorEmail: session.user.email,
			organizationId: org.id,
			targetType: "api_key",
			targetId: data.keyId,
			targetLabel: keys.apiKeys.find((key) => key.id === data.keyId)?.name ?? null,
		});
		return { revoked: true };
	});
