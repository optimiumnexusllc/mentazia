/**
 * Our keys for signing requests to pawaPay. Mentazia makes the key pair, seals
 * the private half and shows the public half; requests are signed only once the
 * administrator confirms the key was added in the pawaPay dashboard, since a
 * signature with a key pawaPay does not know would be refused. A rotation makes a
 * new pending key while the active one keeps signing, until the new one is confirmed.
 *
 * When the account accepts only signed requests, the confirmation is checked
 * with pawaPay first: an empty payment page request signed with the pending key
 * is refused for its body (the signature passed) or with HTTP_SIGNATURE_ERROR
 * (pawaPay does not know the key). Every change of the keys happens with the
 * provider's row locked, so two administrators never overwrite each other's key.
 */

import type { MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import type { DbConnection } from "../db/db-connection";
import {
	mobileMoneyProviders,
	type SigningKeyCheck,
	type StoredSigningKey,
	type StoredSigningKeys,
} from "../db/schema-mobile-money";
import { SEALED } from "../sealed-contexts";
import { openSecret, sealSecret } from "../secret-box";
import {
	listProviderConfigs,
	lockedProviderRow,
	type ProviderConfigView,
	type ProviderRow,
	providerClient,
	providerRow,
	storedAccount,
} from "./config-store";
import { generateSigningKey } from "./http-signatures";
import { journal } from "./journal";
import type { PawaPayClient } from "./pawapay";
import type { FetchLike } from "./types";

export type SigningKeyResult = { ok: true; config: ProviderConfigView } | { ok: false; error: string };

async function configOf(provider: MobileMoneyProviderId): Promise<ProviderConfigView> {
	const config = (await listProviderConfigs()).find((entry) => entry.provider === provider);
	if (!config) throw new Error("not_configured");
	return config;
}

async function store(
	tx: DbConnection,
	provider: MobileMoneyProviderId,
	keys: StoredSigningKeys,
	actor: string,
): Promise<void> {
	await tx
		.update(mobileMoneyProviders)
		.set({ signingKeys: keys, updatedBy: actor })
		.where(eq(mobileMoneyProviders.provider, provider));
}

/** Makes a new key pair, pending until confirmed; a pending key not yet confirmed is replaced. */
export async function createSigningKey(provider: MobileMoneyProviderId, actor: string): Promise<SigningKeyResult> {
	if (provider !== "pawapay") return { ok: false, error: "signing_not_supported" };
	const pair = generateSigningKey();
	const pending = {
		keyId: pair.keyId,
		publicKeyPem: pair.publicKeyPem,
		sealedPrivateKey: sealSecret(pair.privateKeyPem, SEALED.mobileMoneySigningKey),
		createdAt: new Date().toISOString(),
	};
	const created = await db.transaction(async (tx) => {
		const row = await lockedProviderRow(tx, provider);
		if (!row) return false;
		await store(tx, provider, { active: row.signingKeys?.active ?? null, pending }, actor);
		await journal(
			{
				kind: "signing_key_created",
				actor,
				provider,
				detail: { keyId: pair.keyId, replacedPending: row.signingKeys?.pending?.keyId ?? null },
			},
			tx,
		);
		return true;
	});
	if (!created) return { ok: false, error: "not_configured" };
	return { ok: true, config: await configOf(provider) };
}

/** Whether pawaPay refuses unsigned requests: read now, or as last read if pawaPay cannot be reached. */
async function signedRequestsOnly(client: PawaPayClient, row: ProviderRow): Promise<boolean> {
	try {
		return (await client.activeConfiguration()).signedRequestsOnly === true;
	} catch {
		return storedAccount(row)?.signedRequestsOnly === true;
	}
}

/** Asks pawaPay whether it knows the pending key, when the account checks signatures at all. */
async function checkWithPawaPay(
	provider: MobileMoneyProviderId,
	row: ProviderRow,
	pending: StoredSigningKey,
	fetchImpl: FetchLike | undefined,
): Promise<SigningKeyCheck> {
	const at = new Date().toISOString();
	const privateKeyPem = openSecret(pending.sealedPrivateKey, SEALED.mobileMoneySigningKey);
	if (!privateKeyPem) return { at, result: "unknown", message: "sealed_key_unreadable" };
	const loaded = await providerClient(provider, fetchImpl, { signing: { keyId: pending.keyId, privateKeyPem } });
	if (!loaded) return { at, result: "unknown", message: "not_configured" };
	const client = loaded.client as PawaPayClient;
	if (!(await signedRequestsOnly(client, row)))
		return { at, result: "not_checked", message: "signed_requests_optional" };
	const probe = await client.probeSigning();
	return { at, result: probe.outcome, message: probe.message };
}

/**
 * The administrator added the pending key in pawaPay: requests are signed with
 * it from now on, unless pawaPay, which checks signatures on this account, says it does not know it.
 */
export async function confirmSigningKey(
	provider: MobileMoneyProviderId,
	keyId: string,
	actor: string,
	fetchImpl?: FetchLike,
): Promise<SigningKeyResult> {
	const row = await providerRow(provider);
	const pending = row?.signingKeys?.pending;
	if (!row || !pending || pending.keyId !== keyId) return { ok: false, error: "no_pending_key" };
	const check = await checkWithPawaPay(provider, row, pending, fetchImpl);
	if (check.result === "refused" || check.result === "unknown") {
		await journal({ kind: "signing_key_check_failed", actor, provider, detail: { keyId, ...check } });
		return { ok: false, error: check.result === "refused" ? "signing_key_refused" : "signing_key_unchecked" };
	}
	const done = await db.transaction(async (tx) => {
		const locked = await lockedProviderRow(tx, provider);
		const current = locked?.signingKeys?.pending;
		// Replaced or confirmed by someone else while pawaPay was asked: this confirmation is about a key that is gone.
		if (!locked || !current || current.keyId !== keyId) return false;
		const before = locked.signingKeys?.active?.keyId ?? null;
		await store(tx, provider, { active: { ...current, check }, pending: null }, actor);
		await journal(
			{ kind: "signing_key_activated", actor, provider, detail: { before, after: keyId, check: check.result } },
			tx,
		);
		return true;
	});
	if (!done) return { ok: false, error: "no_pending_key" };
	return { ok: true, config: await configOf(provider) };
}

/** Stops signing (or drops a pending key): for a key removed from the pawaPay dashboard. */
export async function removeSigningKey(
	provider: MobileMoneyProviderId,
	which: "active" | "pending",
	actor: string,
): Promise<SigningKeyResult> {
	const removed = await db.transaction(async (tx) => {
		const row = await lockedProviderRow(tx, provider);
		const keys = row?.signingKeys;
		const key = keys?.[which];
		if (!row || !keys || !key) return null;
		await store(tx, provider, { ...keys, [which]: null }, actor);
		await journal({ kind: "signing_key_removed", actor, provider, detail: { which, keyId: key.keyId } }, tx);
		return key;
	});
	if (!removed) return { ok: false, error: "no_key" };
	return { ok: true, config: await configOf(provider) };
}
