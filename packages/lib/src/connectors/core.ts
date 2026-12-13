/**
 * What every connector shares: its sealed credentials and settings, the session
 * a write runs in (refused until the brand proved it owns the site and the last
 * connection test passed), and the adapter that registers it as an apply channel.
 */

import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { ApplyError } from "../apply/errors";
import type { ChangeLine, ChannelDriver, DriverApplied, DriverContext, DriverState } from "../apply/registry";
import type { ValidAsset } from "../apply/validate";
import type { Verification } from "../apply/verify";
import { db } from "../db/db";
import {
	type BrandConnector,
	brandConnectors,
	type ConnectorCapabilities,
	type ConnectorPlatform,
} from "../db/schema-cms";
import { verifiedDomain } from "../search-engines/site-ownership";
import { openSecret, sealSecret } from "../secret-box";
import type { HttpOptions } from "./http";

export interface ConnectorSession<S, C> {
	readonly brandId: string;
	/** The domain the brand proved it owns. */
	readonly domain: string;
	readonly settings: S;
	readonly credentials: C;
	readonly accessExpiresAt: Date | null;
	readonly http: HttpOptions;
	readonly now: () => number;
	/** Keeps a refreshed access token (Shopify's expire): sealed again, never logged. */
	saveCredentials(next: C, accessExpiresAt: Date | null): Promise<void>;
}

export interface ConnectorDefinition<S, C> {
	readonly platform: ConnectorPlatform;
	readonly settingsSchema: z.ZodType<S>;
	readonly credentialsSchema: z.ZodType<C>;
	/** Whether content can go live through it (false for GitHub, where the pull request is the review). */
	readonly publishable: boolean;
	/** What the customer sees to recognize the credentials, never enough to use them. */
	hint(credentials: C): string;
	/** Checks the credentials and permissions against the platform itself; a "domain" check ties it to the brand's site. */
	test(session: ConnectorSession<S, C>): Promise<ConnectorCapabilities>;
	supports(asset: ValidAsset, settings: S): boolean;
	preview(session: ConnectorSession<S, C>, asset: ValidAsset, ctx: DriverContext): Promise<readonly ChangeLine[]>;
	apply(session: ConnectorSession<S, C>, asset: ValidAsset, ctx: DriverContext): Promise<DriverApplied>;
	undo(
		session: ConnectorSession<S, C>,
		undo: Record<string, unknown>,
		ctx: DriverContext,
	): Promise<readonly ChangeLine[]>;
	verify?(
		session: ConnectorSession<S, C>,
		asset: ValidAsset,
		undo: Record<string, unknown>,
		ctx: DriverContext,
	): Promise<Verification | null>;
	gone?(
		session: ConnectorSession<S, C>,
		applied: readonly { assetId: string; undo: Record<string, unknown> }[],
	): Promise<string[]>;
}

export async function connectorRow(brandId: string, platform: ConnectorPlatform): Promise<BrandConnector | null> {
	const [row] = await db
		.select()
		.from(brandConnectors)
		.where(and(eq(brandConnectors.brandId, brandId), eq(brandConnectors.platform, platform)))
		.limit(1);
	return row ?? null;
}

export function sealCredentials(credentials: unknown): string {
	return sealSecret(JSON.stringify(credentials));
}

export function openCredentials<C>(definition: ConnectorDefinition<unknown, C>, sealed: string): C {
	const plain = openSecret(sealed);
	if (!plain) throw new ApplyError("connector-auth");
	try {
		return definition.credentialsSchema.parse(JSON.parse(plain));
	} catch (error) {
		throw new ApplyError("connector-auth", { cause: error });
	}
}

export function readSettings<S>(definition: ConnectorDefinition<S, unknown>, value: unknown): S {
	const parsed = definition.settingsSchema.safeParse(value);
	if (!parsed.success) throw new ApplyError("invalid", { detail: "settings" });
	return parsed.data;
}

export function makeSession<S, C>(
	definition: ConnectorDefinition<S, C>,
	input: {
		brandId: string;
		domain: string;
		settings: S;
		credentials: C;
		accessExpiresAt: Date | null;
		http: HttpOptions;
		persist: boolean;
	},
): ConnectorSession<S, C> {
	const holder = { credentials: input.credentials, accessExpiresAt: input.accessExpiresAt };
	return {
		brandId: input.brandId,
		domain: input.domain,
		settings: input.settings,
		get credentials() {
			return holder.credentials;
		},
		get accessExpiresAt() {
			return holder.accessExpiresAt;
		},
		http: input.http,
		now: input.http.now ?? Date.now,
		async saveCredentials(next, accessExpiresAt) {
			holder.credentials = next;
			holder.accessExpiresAt = accessExpiresAt;
			if (!input.persist) return;
			await db
				.update(brandConnectors)
				.set({ credentialsSealed: sealCredentials(next), accessExpiresAt })
				.where(and(eq(brandConnectors.brandId, input.brandId), eq(brandConnectors.platform, definition.platform)));
		},
	};
}

function domainProven(row: BrandConnector): boolean {
	return row.capabilities?.checks.find((check) => check.key === "domain")?.ok !== false;
}

/**
 * The session a write runs in: refused before the brand proved it owns its site,
 * and while the connector is untested, failing, or tied to another domain.
 */
export async function openSession<S, C>(
	definition: ConnectorDefinition<S, C>,
	brandId: string,
	http: HttpOptions,
): Promise<ConnectorSession<S, C>> {
	const domain = await verifiedDomain(brandId);
	if (!domain) throw new ApplyError("unverified");
	const row = await connectorRow(brandId, definition.platform);
	if (row?.status !== "connected") throw new ApplyError("not-connected");
	if (!domainProven(row)) throw new ApplyError("domain-mismatch");
	return makeSession(definition, {
		brandId,
		domain,
		settings: readSettings(definition, row.settings),
		credentials: openCredentials(definition as ConnectorDefinition<unknown, C>, row.credentialsSealed),
		accessExpiresAt: row.accessExpiresAt,
		http,
		persist: true,
	});
}

function httpOf(ctx: Pick<DriverContext, "transport" | "sleep" | "now">): HttpOptions {
	return { transport: ctx.transport, sleep: ctx.sleep, now: ctx.now };
}

/** Registers a connector as an apply channel: the service then offers it next to WordPress. */
export function driverFor<S, C>(definition: ConnectorDefinition<S, C>, label: () => string): ChannelDriver {
	const session = (ctx: DriverContext) => openSession(definition, ctx.brandId, httpOf(ctx));
	return {
		id: definition.platform,
		async state(brandId): Promise<DriverState | null> {
			const row = await connectorRow(brandId, definition.platform);
			if (!row) return null;
			const parsed = definition.settingsSchema.safeParse(row.settings);
			const settings = parsed.success ? parsed.data : null;
			const publish = Boolean(settings && (settings as { publishAllowed?: boolean }).publishAllowed);
			return {
				id: definition.platform,
				label: label(),
				ready: row.status === "connected" && settings !== null && domainProven(row),
				publishAllowed: definition.publishable && publish,
				settings: (settings ?? {}) as Record<string, unknown>,
			};
		},
		supports: (asset, state) => definition.supports(asset, state.settings as S),
		preview: async (asset, ctx) => definition.preview(await session(ctx), asset, ctx),
		apply: async (asset, ctx) => definition.apply(await session(ctx), asset, ctx),
		undo: async (undo, ctx) => definition.undo(await session(ctx), undo, ctx),
		verify: async (asset, undo, ctx) =>
			definition.verify ? definition.verify(await session(ctx), asset, undo, ctx) : null,
		gone: async (applied, ctx) =>
			definition.gone ? definition.gone(await session({ ...ctx, assetId: "", mode: null }), applied) : [],
	};
}
