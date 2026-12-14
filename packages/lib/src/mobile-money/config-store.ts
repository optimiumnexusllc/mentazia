/**
 * Provider settings entered in the console. Credentials are sealed before they
 * are written and opened only to call the provider; what leaves this module for
 * a browser is the hint. Any change of credentials or mode switches the provider
 * off until a new connection test passes.
 *
 * Only a live account is offered to customers: in test mode payments confirm by
 * themselves, so a test account is offered only to the organizations listed for
 * it, and a payment made in test mode grants a plan only to them.
 */

import { randomBytes } from "node:crypto";
import {
	ACTIVATABLE_PROVIDERS,
	isActivatableProvider,
	isMobileMoneyProviderId,
	MOBILE_MONEY_PROVIDERS,
	type MobileMoneyProviderId,
	PROVIDER_COUNTRIES,
} from "@workspace/config/mobile-money";
import { and, eq } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import { mobileMoneyProviders, type SigningKeyCheck, type StoredSigningKey } from "../db/schema-mobile-money";
import { SEALED } from "../sealed-contexts";
import { openSecret, sealSecret } from "../secret-box";
import { sameSecret } from "./http";
import { journal } from "./journal";
import { type PawaPayAccount, type PawaPayAvailability, type PawaPayClient, pawaPayCollectCountries } from "./pawapay";
import { buildProvider, checkCredentials, credentialsFingerprint } from "./providers";
import type { FetchLike, MobileMoneyProvider, ProviderMode, RequestSigningKey } from "./types";

const WEBHOOK_TOKEN_BYTES = 24;
const MAX_TEST_ORGANIZATIONS = 20;
const MAX_ORGANIZATION_ID = 200;

export function newWebhookToken(): string {
	return `mzw_${randomBytes(WEBHOOK_TOKEN_BYTES).toString("base64url")}`;
}

export interface ProviderConfigView {
	provider: MobileMoneyProviderId;
	configured: boolean;
	mode: ProviderMode;
	enabled: boolean;
	credentialHint: string | null;
	countries: string[];
	supportedCountries: string[];
	testOrganizationIds: string[];
	webhookToken: string | null;
	testedAt: string | null;
	testOk: boolean;
	testMessage: string | null;
	updatedAt: string | null;
	/** pawaPay: what the account has switched on, as last read, with wallet availability. */
	account: {
		config: PawaPayAccount | null;
		configAt: string | null;
		availability: PawaPayAvailability[];
		availabilityAt: string | null;
	} | null;
	/** Public halves of our request signing keys; the private ones never leave the server. */
	signing: { active: PublicSigningKey | null; pending: PublicSigningKey | null } | null;
}

export interface PublicSigningKey {
	keyId: string;
	publicKeyPem: string;
	createdAt: string;
	/** pawaPay's answer when the key was confirmed. */
	check: SigningKeyCheck | null;
}

export type ProviderRow = typeof mobileMoneyProviders.$inferSelect;

function publicKey(key: StoredSigningKey | null | undefined): PublicSigningKey | null {
	return key
		? { keyId: key.keyId, publicKeyPem: key.publicKeyPem, createdAt: key.createdAt, check: key.check ?? null }
		: null;
}

export function storedAccount(row: Pick<ProviderRow, "accountConfig"> | undefined): PawaPayAccount | null {
	return (row?.accountConfig as PawaPayAccount | null | undefined) ?? null;
}

export function storedAvailability(row: Pick<ProviderRow, "availability"> | undefined): PawaPayAvailability[] {
	return (row?.availability as PawaPayAvailability[] | null | undefined) ?? [];
}

function supportedCountries(provider: MobileMoneyProviderId, row: ProviderRow | undefined): string[] {
	if (provider === "pawapay") return pawaPayCollectCountries(storedAccount(row));
	return Object.keys(PROVIDER_COUNTRIES[provider]);
}

function view(provider: MobileMoneyProviderId, row: ProviderRow | undefined): ProviderConfigView {
	const pawaPay = provider === "pawapay";
	return {
		provider,
		configured: Boolean(row),
		mode: row?.mode === "live" ? "live" : "test",
		enabled: row?.enabled ?? false,
		credentialHint: row?.credentialHint ?? null,
		countries: row?.countries ?? [],
		supportedCountries: supportedCountries(provider, row),
		testOrganizationIds: row?.testOrganizationIds ?? [],
		webhookToken: row?.webhookToken ?? null,
		testedAt: row?.testedAt?.toISOString() ?? null,
		testOk: row?.testOk ?? false,
		testMessage: row?.testMessage ?? null,
		updatedAt: row?.updatedAt.toISOString() ?? null,
		account: pawaPay
			? {
					config: storedAccount(row),
					configAt: row?.accountConfigAt?.toISOString() ?? null,
					availability: storedAvailability(row),
					availabilityAt: row?.availabilityAt?.toISOString() ?? null,
				}
			: null,
		signing: pawaPay
			? { active: publicKey(row?.signingKeys?.active), pending: publicKey(row?.signingKeys?.pending) }
			: null,
	};
}

/** The providers an administrator can set up; a retired one (CinetPay) is not listed. */
export async function listProviderConfigs(): Promise<ProviderConfigView[]> {
	const rows = await db.select().from(mobileMoneyProviders);
	return ACTIVATABLE_PROVIDERS.map((id) =>
		view(
			id,
			rows.find((row) => row.provider === id),
		),
	);
}

export async function providerRow(provider: MobileMoneyProviderId): Promise<ProviderRow | undefined> {
	const [row] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, provider));
	return row;
}

/** The row, locked until the caller's transaction ends: read-modify-write of the settings never loses a change. */
export async function lockedProviderRow(
	tx: DbConnection,
	provider: MobileMoneyProviderId,
): Promise<ProviderRow | undefined> {
	const [row] = await tx
		.select()
		.from(mobileMoneyProviders)
		.where(eq(mobileMoneyProviders.provider, provider))
		.for("update");
	return row;
}

/** Matches the row only while it still holds these credentials in this mode: what was learnt with them stays theirs. */
function sameAccount(row: ProviderRow) {
	return and(
		eq(mobileMoneyProviders.provider, row.provider),
		eq(mobileMoneyProviders.sealedCredentials, row.sealedCredentials),
		eq(mobileMoneyProviders.mode, row.mode),
	);
}

export type SaveConfigResult = { ok: true; config: ProviderConfigView } | { ok: false; error: string };

function auditView(row: ProviderRow | undefined) {
	return row
		? {
				mode: row.mode,
				enabled: row.enabled,
				hint: row.credentialHint,
				countries: row.countries,
				testOrganizationIds: row.testOrganizationIds,
			}
		: null;
}

/**
 * The mode a save ends with: a Flutterwave key says whether it is a test or a
 * live key, whatever the form says; CinetPay keys do not, so the administrator's
 * choice stands. Used to ask for the "LIVE" confirmation before saving.
 */
export function modeAfterSave(
	provider: MobileMoneyProviderId,
	credentials: Record<string, unknown> | null | undefined,
	requested: ProviderMode,
	storedMode: string | null,
): ProviderMode {
	if (credentials) {
		const checked = checkCredentials(provider, credentials);
		if (checked.ok && checked.mode) return checked.mode;
		return requested;
	}
	if (provider === "flutterwave" && storedMode) return storedMode === "live" ? "live" : "test";
	return requested;
}

function cleanOrganizationIds(ids: string[] | undefined, fallback: string[]): string[] {
	if (!ids) return fallback;
	const cleaned = ids.map((id) => id.trim()).filter((id) => id.length > 0 && id.length <= MAX_ORGANIZATION_ID);
	return [...new Set(cleaned)].slice(0, MAX_TEST_ORGANIZATIONS);
}

export async function storedProviderMode(provider: MobileMoneyProviderId): Promise<ProviderMode | null> {
	const row = await providerRow(provider);
	if (!row) return null;
	return row.mode === "live" ? "live" : "test";
}

/**
 * The new account (or environment) has not been given our key yet: the active key
 * goes back to pending, so requests stay unsigned until the administrator confirms it there.
 */
function unconfirmedKeys(keys: ProviderRow["signingKeys"] | undefined): ProviderRow["signingKeys"] {
	if (!keys) return null;
	return { active: null, pending: keys.pending ?? keys.active };
}

/** pawaPay's countries come from its active configuration, never from the form. */
function formCountries(
	provider: MobileMoneyProviderId,
	requested: string[],
	before: ProviderRow | undefined,
): string[] {
	if (provider === "pawapay") return before?.countries ?? [];
	const supported = PROVIDER_COUNTRIES[provider];
	return [...new Set(requested.map((code) => code.toUpperCase()))].filter((code) => Object.hasOwn(supported, code));
}

/** Credentials are optional on an update: left out, the stored ones are kept (and stay hidden). */
export async function saveProviderConfig(input: {
	provider: MobileMoneyProviderId;
	credentials?: Record<string, unknown> | null;
	countries: string[];
	mode: ProviderMode;
	/** Organizations allowed to pay through the provider in test mode; left out, the stored list is kept. */
	testOrganizationIds?: string[];
	actor: string;
}): Promise<SaveConfigResult> {
	if (!isActivatableProvider(input.provider)) return { ok: false, error: "provider_retired" };
	return db.transaction((tx) => saveLocked(tx, input));
}

async function saveLocked(
	tx: DbConnection,
	input: Parameters<typeof saveProviderConfig>[0],
): Promise<SaveConfigResult> {
	const before = await lockedProviderRow(tx, input.provider);
	const countries = formCountries(input.provider, input.countries, before);
	let sealed = before?.sealedCredentials ?? null;
	let hint = before?.credentialHint ?? null;
	if (input.credentials) {
		const checked = checkCredentials(input.provider, input.credentials);
		if (!checked.ok) return { ok: false, error: checked.error };
		sealed = sealSecret(JSON.stringify(checked.credentials), SEALED.mobileMoneyCredentials);
		hint = checked.hint;
	}
	if (!sealed || !hint) return { ok: false, error: "credentials_required" };
	const mode = modeAfterSave(input.provider, input.credentials, input.mode, before?.mode ?? null);
	const retest = Boolean(input.credentials) || before?.mode !== mode;
	// Another token or environment may be another account: what was read about the old one no longer holds.
	const forget =
		retest && input.provider === "pawapay"
			? {
					countries: [],
					accountConfig: null,
					accountConfigAt: null,
					availability: null,
					availabilityAt: null,
					signingKeys: unconfirmedKeys(before?.signingKeys),
				}
			: {};
	const values = {
		mode,
		sealedCredentials: sealed,
		credentialHint: hint,
		countries,
		testOrganizationIds: cleanOrganizationIds(input.testOrganizationIds, before?.testOrganizationIds ?? []),
		updatedBy: input.actor,
		...(retest ? { enabled: false, testOk: false, testedAt: null, testMessage: null } : {}),
		...forget,
	};
	const [row] = await tx
		.insert(mobileMoneyProviders)
		.values({ provider: input.provider, webhookToken: newWebhookToken(), ...values })
		.onConflictDoUpdate({ target: mobileMoneyProviders.provider, set: values })
		.returning();
	await journal(
		{
			kind: "config_saved",
			actor: input.actor,
			provider: input.provider,
			detail: { before: auditView(before), after: auditView(row), credentialsChanged: Boolean(input.credentials) },
		},
		tx,
	);
	return { ok: true, config: view(input.provider, row) };
}

export interface LoadedProvider {
	client: MobileMoneyProvider;
	row: ProviderRow;
	/** Of the credentials the client uses: see `credentialsFingerprint`. */
	fingerprint: string;
}

/** The provider client for a stored configuration, whether or not it is enabled. */
export async function providerClient(
	provider: MobileMoneyProviderId,
	fetchImpl?: FetchLike,
	options: { signing?: RequestSigningKey | null } = {},
): Promise<LoadedProvider | null> {
	const row = await providerRow(provider);
	if (!row) return null;
	const opened = openSecret(row.sealedCredentials, SEALED.mobileMoneyCredentials);
	if (!opened) return null;
	const credentials: unknown = JSON.parse(opened);
	const mode: ProviderMode = row.mode === "live" ? "live" : "test";
	const signing = options.signing === undefined ? activeSigningKey(row) : options.signing;
	const client = buildProvider(provider, credentials, fetchImpl, { mode, signing });
	return { client, row, fingerprint: credentialsFingerprint(provider, credentials) };
}

export type AccountProblem = "provider_mode_changed" | "provider_account_changed";

/**
 * Why the provider as set up now cannot be asked about (or refund) this payment:
 * keys of the other mode, or of another account, would not know it. A payment
 * made before fingerprints were kept is checked on its mode only.
 */
export function accountProblem(
	payment: { mode: string; accountFingerprint: string | null },
	loaded: Pick<LoadedProvider, "row" | "fingerprint">,
): AccountProblem | null {
	if (loaded.row.mode !== payment.mode) return "provider_mode_changed";
	if (payment.accountFingerprint && payment.accountFingerprint !== loaded.fingerprint)
		return "provider_account_changed";
	return null;
}

/** The key requests are signed with: only one the administrator confirmed is in the provider's dashboard. */
function activeSigningKey(row: ProviderRow): RequestSigningKey | null {
	const active = row.signingKeys?.active;
	const privateKeyPem = active ? openSecret(active.sealedPrivateKey, SEALED.mobileMoneySigningKey) : null;
	return active && privateKeyPem ? { keyId: active.keyId, privateKeyPem } : null;
}

export async function testProviderConfig(
	provider: MobileMoneyProviderId,
	actor: string,
	fetchImpl?: FetchLike,
): Promise<ProviderConfigView> {
	const loaded = await providerClient(provider, fetchImpl);
	if (!loaded) throw new Error("not_configured");
	let outcome: { ok: boolean; message: string };
	try {
		outcome = await loaded.client.testConnection();
	} catch (error) {
		outcome = { ok: false, message: error instanceof Error ? error.message : "Connection failed" };
	}
	const [row] = await db
		.update(mobileMoneyProviders)
		.set({
			testOk: outcome.ok,
			testedAt: new Date(),
			testMessage: outcome.message,
			...(outcome.ok ? {} : { enabled: false }),
		})
		.where(sameAccount(loaded.row))
		.returning();
	// Credentials saved while the test ran: its result was about the old ones and is not kept.
	await journal({
		kind: "connection_tested",
		actor,
		provider,
		detail: { ...outcome, ...(row ? {} : { stale: true }) },
	});
	if (!row) return view(provider, await providerRow(provider));
	if (outcome.ok && provider === "pawapay") {
		try {
			return (await refreshProviderAccount(provider, { actor, fetchImpl, force: true })) ?? view(provider, row);
		} catch {
			return view(provider, row);
		}
	}
	return view(provider, row);
}

const HOUR_MS = 3_600_000;
const ACCOUNT_CONFIG_HOURS = 6;
const ACCOUNT_CONFIG_TTL_MS = ACCOUNT_CONFIG_HOURS * HOUR_MS;

function accountUpdate(
	account: PawaPayAccount | null,
	availability: PawaPayAvailability[] | null,
	countries: string[],
	now: Date,
) {
	return {
		...(account
			? { accountConfig: account as unknown as Record<string, unknown>, accountConfigAt: now, countries }
			: {}),
		...(availability
			? { availability: availability as unknown as Record<string, unknown>[], availabilityAt: now }
			: {}),
	};
}

/**
 * Reads again what the pawaPay account has switched on (countries, wallets,
 * limits, signature settings) and which wallets are up. The countries offered to
 * customers follow the account: there is nothing to tick by hand. The active
 * configuration is read at most every six hours unless forced; availability every time.
 */
export async function refreshProviderAccount(
	provider: MobileMoneyProviderId,
	options: { actor?: string; fetchImpl?: FetchLike; force?: boolean; now?: Date } = {},
): Promise<ProviderConfigView | null> {
	if (provider !== "pawapay") return null;
	const loaded = await providerClient(provider, options.fetchImpl);
	if (!loaded) return null;
	// The worker leaves alone an account whose token has not passed a test: it would only fail every ten minutes.
	if (!options.force && !loaded.row.testOk) return view(provider, loaded.row);
	const client = loaded.client as PawaPayClient;
	const now = options.now ?? new Date();
	const configAt = loaded.row.accountConfigAt?.getTime() ?? 0;
	const configDue = options.force || now.getTime() - configAt > ACCOUNT_CONFIG_TTL_MS;
	const [account, availability] = await Promise.all([
		configDue ? client.activeConfiguration() : Promise.resolve(null),
		client.availability().catch(() => null),
	]);
	const countries = account ? pawaPayCollectCountries(account) : loaded.row.countries;
	const [row] = await db
		.update(mobileMoneyProviders)
		.set(accountUpdate(account, availability, countries, now))
		.where(sameAccount(loaded.row))
		.returning();
	// The token or the environment changed while pawaPay answered: that answer was about the old account.
	if (!row) return view(provider, await providerRow(provider));
	const changed = countries.join() !== loaded.row.countries.join();
	if (account && (options.actor || changed)) {
		await journal({
			kind: "account_refreshed",
			actor: options.actor ?? "worker",
			provider,
			detail: {
				before: { countries: loaded.row.countries },
				after: { countries },
				signedRequestsOnly: account.signedRequestsOnly,
				signedCallbacks: account.signedCallbacks,
			},
		});
	}
	return view(provider, row);
}

export async function setProviderEnabled(
	provider: MobileMoneyProviderId,
	enabled: boolean,
	actor: string,
): Promise<
	| { ok: true; config: ProviderConfigView }
	| { ok: false; error: "not_tested" | "not_configured" | "test_mode" | "provider_retired" }
> {
	const before = await providerRow(provider);
	if (!before) return { ok: false, error: "not_configured" };
	if (enabled && !isActivatableProvider(provider)) return { ok: false, error: "provider_retired" };
	if (enabled && !before.testOk) return { ok: false, error: "not_tested" };
	// A test account confirms payments by itself: customers would get paid plans for nothing.
	if (enabled && before.mode !== "live") return { ok: false, error: "test_mode" };
	const [row] = await db
		.update(mobileMoneyProviders)
		.set({ enabled, updatedBy: actor })
		.where(eq(mobileMoneyProviders.provider, provider))
		.returning();
	await journal({
		kind: enabled ? "config_enabled" : "config_disabled",
		actor,
		provider,
		detail: { mode: row.mode, countries: row.countries, before: { enabled: before.enabled }, after: { enabled } },
	});
	return { ok: true, config: view(provider, row) };
}

export async function rotateWebhookToken(provider: MobileMoneyProviderId, actor: string): Promise<ProviderConfigView> {
	const [row] = await db
		.update(mobileMoneyProviders)
		.set({ webhookToken: newWebhookToken(), updatedBy: actor })
		.where(eq(mobileMoneyProviders.provider, provider))
		.returning();
	if (!row) throw new Error("not_configured");
	await journal({ kind: "webhook_token_rotated", actor, provider });
	return view(provider, row);
}

/**
 * Whether customers of `organizationId` may pay through this provider: a live,
 * enabled, tested account; or, in test mode, a tested account that lists the
 * organization among its test organizations.
 */
export function providerServes(row: ProviderRow, organizationId: string | null | undefined): boolean {
	if (!row.testOk || !isActivatableProvider(row.provider)) return false;
	if (row.mode === "live") return row.enabled;
	return Boolean(organizationId && row.testOrganizationIds.includes(organizationId));
}

/** Providers that collect in `country` for this organization, preferred first (pawaPay before Flutterwave). */
export async function providersForCountry(
	country: string,
	organizationId?: string | null,
): Promise<MobileMoneyProviderId[]> {
	const rows = await db.select().from(mobileMoneyProviders);
	const code = country.toUpperCase();
	return MOBILE_MONEY_PROVIDERS.filter((id) => {
		const row = rows.find((candidate) => candidate.provider === id);
		return row !== undefined && providerServes(row, organizationId) && row.countries.includes(code);
	});
}

/** Every country a provider collects in for this organization (live providers only without one). */
export async function coveredCountries(
	organizationId?: string | null,
): Promise<Record<string, MobileMoneyProviderId[]>> {
	const rows = await db.select().from(mobileMoneyProviders);
	const rank = (provider: string) => MOBILE_MONEY_PROVIDERS.indexOf(provider as MobileMoneyProviderId);
	const pairs = rows
		.filter((row) => isMobileMoneyProviderId(row.provider) && providerServes(row, organizationId))
		.sort((a, b) => rank(a.provider) - rank(b.provider))
		.flatMap((row) => row.countries.map((country) => [country, row.provider as MobileMoneyProviderId] as const));
	const countries = [...new Set(pairs.map(([country]) => country))];
	return Object.fromEntries(
		countries.map((country) => [country, pairs.filter(([code]) => code === country).map(([, provider]) => provider)]),
	);
}

export async function webhookTokenMatches(provider: MobileMoneyProviderId, token: string): Promise<boolean> {
	const row = await providerRow(provider);
	return row ? sameSecret(token, row.webhookToken) : false;
}
