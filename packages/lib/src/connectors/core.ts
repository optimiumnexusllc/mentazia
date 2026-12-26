/**
 * What every connector shares: its sealed credentials and settings, the session
 * a write runs in (refused until the brand proved it owns the site and the last
 * connection test passed), and the adapter that registers it as an apply channel.
 */

import { and, eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { z } from "zod";
import { ApplyError } from "../apply/errors";
import type {
	ChangeLine,
	ChannelDriver,
	DriverApplied,
	DriverContext,
	DriverState,
	DriverUndone,
} from "../apply/registry";
import type { ValidAsset } from "../apply/validate";
import type { Verification } from "../apply/verify";
import { db, pool } from "../db/db";
import {
	type BrandConnector,
	brandConnectors,
	type ConnectorCapabilities,
	type ConnectorPlatform,
} from "../db/schema-cms";
import { SEALED } from "../sealed-contexts";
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
	/**
	 * Refreshes an expiring access token one caller at a time per connector: the
	 * work sees the credentials as last stored (another request may have just
	 * refreshed them) and what it returns is sealed and kept, pair and expiry together.
	 */
	refreshCredentials(
		work: (latest: StoredCredentials<C>) => Promise<StoredCredentials<C>>,
	): Promise<StoredCredentials<C>>;
}

export interface StoredCredentials<C> {
	readonly credentials: C;
	readonly accessExpiresAt: Date | null;
}

export interface ConnectorDefinition<S, C> {
	readonly platform: ConnectorPlatform;
	readonly settingsSchema: z.ZodType<S>;
	readonly credentialsSchema: z.ZodType<C>;
	/** Settings that decide where the credentials are sent: changing one needs the credentials again. */
	readonly endpointSettings?: readonly string[];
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
	): Promise<readonly ChangeLine[] | DriverUndone>;
	supersede?(session: ConnectorSession<S, C>, undo: Record<string, unknown>, ctx: DriverContext): Promise<void>;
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
	return sealSecret(JSON.stringify(credentials), SEALED.connectorCredentials);
}

export function openCredentials<C>(definition: ConnectorDefinition<unknown, C>, sealed: string): C {
	const plain = openSecret(sealed, SEALED.connectorCredentials);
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

const refreshing = new Map<string, Promise<unknown>>();

/** One refresh at a time per key in this process; the row lock does the same across processes. */
async function oneAtATime<T>(key: string, work: () => Promise<T>): Promise<T> {
	const previous = refreshing.get(key) ?? Promise.resolve();
	const run = previous.catch(() => undefined).then(work);
	refreshing.set(key, run);
	try {
		return await run;
	} finally {
		if (refreshing.get(key) === run) refreshing.delete(key);
	}
}

/**
 * Serialized across processes by an advisory lock held on its own connection, not by a row lock inside a
 * transaction: the provider's answer (seconds) never keeps a transaction open or the row locked, and the
 * rotated pair is written in a short statement of its own. The lock is released with the connection if
 * anything goes wrong, so a crash never leaves it held. Reads and writes go through that same connection:
 * asking the pool for a second one while holding the first can exhaust it.
 */
export async function refreshStored<S, C>(
	definition: ConnectorDefinition<S, C>,
	brandId: string,
	work: (latest: StoredCredentials<C>) => Promise<StoredCredentials<C>>,
): Promise<StoredCredentials<C>> {
	const key = `connector-refresh:${brandId}:${definition.platform}`;
	const client = await pool.connect();
	let broken: Error | undefined;
	try {
		await client.query("select pg_advisory_lock(hashtext($1))", [key]);
		try {
			return await refreshLocked(drizzle({ client }), definition, brandId, work);
		} finally {
			await client.query("select pg_advisory_unlock(hashtext($1))", [key]).catch((error: Error) => {
				broken = error;
			});
		}
	} finally {
		client.release(broken);
	}
}

async function refreshLocked<S, C>(
	conn: NodePgDatabase,
	definition: ConnectorDefinition<S, C>,
	brandId: string,
	work: (latest: StoredCredentials<C>) => Promise<StoredCredentials<C>>,
): Promise<StoredCredentials<C>> {
	const where = and(eq(brandConnectors.brandId, brandId), eq(brandConnectors.platform, definition.platform));
	const [row] = await conn.select().from(brandConnectors).where(where).limit(1);
	if (!row) throw new ApplyError("not-connected");
	const latest = {
		credentials: openCredentials(definition as ConnectorDefinition<unknown, C>, row.credentialsSealed),
		accessExpiresAt: row.accessExpiresAt,
	};
	const next = await work(latest);
	if (next === latest) return next;
	const save = () =>
		conn
			.update(brandConnectors)
			.set({ credentialsSealed: sealCredentials(next.credentials), accessExpiresAt: next.accessExpiresAt })
			// A reconnection saved meanwhile wins over this refresh.
			.where(and(where, eq(brandConnectors.credentialsSealed, row.credentialsSealed)));
	try {
		await save().catch(save);
	} catch (error) {
		// The provider has already rotated the pair: unsaved, the stored one is spent and the store must reconnect.
		console.error(
			`[connectors] ${definition.platform} for brand ${brandId}: refreshed credentials could not be saved; reconnect the store if the next call fails`,
			error,
		);
		throw error;
	}
	return next;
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
		refreshCredentials(work) {
			return oneAtATime(`${input.brandId}:${definition.platform}`, async () => {
				const next = input.persist
					? await refreshStored(definition, input.brandId, work)
					: await work({ credentials: holder.credentials, accessExpiresAt: holder.accessExpiresAt });
				holder.credentials = next.credentials;
				holder.accessExpiresAt = next.accessExpiresAt;
				return next;
			});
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

async function undoneInTurn<O>(ops: readonly O[], undoOne: (op: O) => Promise<unknown>): Promise<O[]> {
	const last = ops.at(-1);
	if (last === undefined) return [];
	try {
		await undoOne(last);
	} catch {
		return [...ops];
	}
	return undoneInTurn(ops.slice(0, -1), undoOne);
}

/**
 * A multi-step apply failed midway: takes back the steps already made, last
 * first. What cannot be taken back rides on the error, for the service to keep.
 */
export async function rolledBack<O>(
	error: unknown,
	ops: readonly O[],
	undoOne: (op: O) => Promise<unknown>,
): Promise<unknown> {
	const left = await undoneInTurn(ops, undoOne);
	if (!left.length) return error;
	const failure = error instanceof ApplyError ? error : new ApplyError("connector-unreachable", { cause: error });
	return new ApplyError(failure.code, {
		cause: failure,
		detail: `${failure.detail ?? failure.code}; partial`,
		leftover: { ops: left },
	});
}

function isUndone(value: readonly ChangeLine[] | DriverUndone): value is DriverUndone {
	return !Array.isArray(value);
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
		undo: async (undo, ctx) => {
			const done = await definition.undo(await session(ctx), undo, ctx);
			return isUndone(done) ? done : { changes: done };
		},
		supersede: definition.supersede
			? async (undo, ctx) => definition.supersede?.(await session(ctx), undo, ctx)
			: undefined,
		verify: async (asset, undo, ctx) =>
			definition.verify ? definition.verify(await session(ctx), asset, undo, ctx) : null,
		gone: async (applied, ctx) =>
			definition.gone ? definition.gone(await session({ ...ctx, assetId: "", mode: null }), applied) : [],
	};
}
