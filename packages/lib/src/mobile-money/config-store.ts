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
	isMobileMoneyProviderId,
	MOBILE_MONEY_PROVIDERS,
	type MobileMoneyProviderId,
	PROVIDER_COUNTRIES,
} from "@workspace/config/mobile-money";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { mobileMoneyProviders } from "../db/schema-mobile-money";
import { openSecret, sealSecret } from "../secret-box";
import { sameSecret } from "./http";
import { journal } from "./journal";
import { buildProvider, checkCredentials } from "./providers";
import type { FetchLike, MobileMoneyProvider, ProviderMode } from "./types";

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
}

type ProviderRow = typeof mobileMoneyProviders.$inferSelect;

function view(provider: MobileMoneyProviderId, row: ProviderRow | undefined): ProviderConfigView {
	return {
		provider,
		configured: Boolean(row),
		mode: row?.mode === "live" ? "live" : "test",
		enabled: row?.enabled ?? false,
		credentialHint: row?.credentialHint ?? null,
		countries: row?.countries ?? [],
		supportedCountries: Object.keys(PROVIDER_COUNTRIES[provider]),
		testOrganizationIds: row?.testOrganizationIds ?? [],
		webhookToken: row?.webhookToken ?? null,
		testedAt: row?.testedAt?.toISOString() ?? null,
		testOk: row?.testOk ?? false,
		testMessage: row?.testMessage ?? null,
		updatedAt: row?.updatedAt.toISOString() ?? null,
	};
}

export async function listProviderConfigs(): Promise<ProviderConfigView[]> {
	const rows = await db.select().from(mobileMoneyProviders);
	return MOBILE_MONEY_PROVIDERS.map((id) =>
		view(
			id,
			rows.find((row) => row.provider === id),
		),
	);
}

async function providerRow(provider: MobileMoneyProviderId): Promise<ProviderRow | undefined> {
	const [row] = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.provider, provider));
	return row;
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
	const before = await providerRow(input.provider);
	const supported = PROVIDER_COUNTRIES[input.provider];
	const countries = [...new Set(input.countries.map((code) => code.toUpperCase()))].filter((code) =>
		Object.hasOwn(supported, code),
	);
	let sealed = before?.sealedCredentials ?? null;
	let hint = before?.credentialHint ?? null;
	if (input.credentials) {
		const checked = checkCredentials(input.provider, input.credentials);
		if (!checked.ok) return { ok: false, error: checked.error };
		sealed = sealSecret(JSON.stringify(checked.credentials));
		hint = checked.hint;
	}
	if (!sealed || !hint) return { ok: false, error: "credentials_required" };
	const mode = modeAfterSave(input.provider, input.credentials, input.mode, before?.mode ?? null);
	const retest = Boolean(input.credentials) || before?.mode !== mode;
	const values = {
		mode,
		sealedCredentials: sealed,
		credentialHint: hint,
		countries,
		testOrganizationIds: cleanOrganizationIds(input.testOrganizationIds, before?.testOrganizationIds ?? []),
		updatedBy: input.actor,
		...(retest ? { enabled: false, testOk: false, testedAt: null, testMessage: null } : {}),
	};
	const [row] = await db
		.insert(mobileMoneyProviders)
		.values({ provider: input.provider, webhookToken: newWebhookToken(), ...values })
		.onConflictDoUpdate({ target: mobileMoneyProviders.provider, set: values })
		.returning();
	await journal({
		kind: "config_saved",
		actor: input.actor,
		provider: input.provider,
		detail: { before: auditView(before), after: auditView(row), credentialsChanged: Boolean(input.credentials) },
	});
	return { ok: true, config: view(input.provider, row) };
}

/** The provider client for a stored configuration, whether or not it is enabled. */
export async function providerClient(
	provider: MobileMoneyProviderId,
	fetchImpl?: FetchLike,
): Promise<{ client: MobileMoneyProvider; row: ProviderRow } | null> {
	const row = await providerRow(provider);
	if (!row) return null;
	const opened = openSecret(row.sealedCredentials);
	if (!opened) return null;
	return { client: buildProvider(provider, JSON.parse(opened), fetchImpl), row };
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
		.where(eq(mobileMoneyProviders.provider, provider))
		.returning();
	await journal({ kind: "connection_tested", actor, provider, detail: outcome });
	return view(provider, row);
}

export async function setProviderEnabled(
	provider: MobileMoneyProviderId,
	enabled: boolean,
	actor: string,
): Promise<
	{ ok: true; config: ProviderConfigView } | { ok: false; error: "not_tested" | "not_configured" | "test_mode" }
> {
	const before = await providerRow(provider);
	if (!before) return { ok: false, error: "not_configured" };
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
	if (!row.testOk) return false;
	if (row.mode === "live") return row.enabled;
	return Boolean(organizationId && row.testOrganizationIds.includes(organizationId));
}

/** Providers that collect in `country` for this organization, in the order the console lists them. */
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
	const pairs = rows
		.filter((row) => isMobileMoneyProviderId(row.provider) && providerServes(row, organizationId))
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
