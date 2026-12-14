/**
 * Provider settings entered in the console. Credentials are sealed before they
 * are written and opened only to call the provider; what leaves this module for
 * a browser is the hint. Any change of credentials or mode switches the provider
 * off until a new connection test passes.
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
	return row ? { mode: row.mode, enabled: row.enabled, hint: row.credentialHint, countries: row.countries } : null;
}

/** Credentials are optional on an update: left out, the stored ones are kept (and stay hidden). */
export async function saveProviderConfig(input: {
	provider: MobileMoneyProviderId;
	credentials?: Record<string, unknown> | null;
	countries: string[];
	mode: ProviderMode;
	actor: string;
}): Promise<SaveConfigResult> {
	const before = await providerRow(input.provider);
	const supported = PROVIDER_COUNTRIES[input.provider];
	const countries = [...new Set(input.countries.map((code) => code.toUpperCase()))].filter((code) =>
		Object.hasOwn(supported, code),
	);
	let sealed = before?.sealedCredentials ?? null;
	let hint = before?.credentialHint ?? null;
	let mode = input.mode;
	if (input.credentials) {
		const checked = checkCredentials(input.provider, input.credentials);
		if (!checked.ok) return { ok: false, error: checked.error };
		sealed = sealSecret(JSON.stringify(checked.credentials));
		hint = checked.hint;
		mode = checked.mode ?? input.mode;
	}
	if (!sealed || !hint) return { ok: false, error: "credentials_required" };
	if (!input.credentials && before && before.mode !== mode && input.provider === "flutterwave") {
		// A Flutterwave key is either a test or a live key: the mode follows the key.
		mode = before.mode === "live" ? "live" : "test";
	}
	const retest = Boolean(input.credentials) || before?.mode !== mode;
	const values = {
		mode,
		sealedCredentials: sealed,
		credentialHint: hint,
		countries,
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
): Promise<{ ok: true; config: ProviderConfigView } | { ok: false; error: "not_tested" | "not_configured" }> {
	const before = await providerRow(provider);
	if (!before) return { ok: false, error: "not_configured" };
	if (enabled && !before.testOk) return { ok: false, error: "not_tested" };
	const [row] = await db
		.update(mobileMoneyProviders)
		.set({ enabled, updatedBy: actor })
		.where(eq(mobileMoneyProviders.provider, provider))
		.returning();
	await journal({
		kind: enabled ? "config_enabled" : "config_disabled",
		actor,
		provider,
		detail: { mode: row.mode, countries: row.countries },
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

/** Enabled, tested providers that collect in `country`, in the order the console lists them. */
export async function providersForCountry(country: string): Promise<MobileMoneyProviderId[]> {
	const rows = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.enabled, true));
	const code = country.toUpperCase();
	return MOBILE_MONEY_PROVIDERS.filter((id) => {
		const row = rows.find((candidate) => candidate.provider === id);
		return row?.testOk === true && row.countries.includes(code);
	});
}

/** Every country an enabled provider collects in, with the providers for each. */
export async function coveredCountries(): Promise<Record<string, MobileMoneyProviderId[]>> {
	const rows = await db.select().from(mobileMoneyProviders).where(eq(mobileMoneyProviders.enabled, true));
	const pairs = rows
		.filter((row) => row.testOk && isMobileMoneyProviderId(row.provider))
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
