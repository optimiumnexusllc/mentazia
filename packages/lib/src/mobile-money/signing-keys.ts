/**
 * Our keys for signing requests to pawaPay. Mentazia makes the key pair, seals
 * the private half and shows the public half; requests are signed only once the
 * administrator confirms the key was added in the pawaPay dashboard, since a
 * signature with a key pawaPay does not know would be refused. A rotation makes a
 * new pending key while the active one keeps signing, until the new one is confirmed.
 */

import type { MobileMoneyProviderId } from "@workspace/config/mobile-money";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { mobileMoneyProviders, type StoredSigningKeys } from "../db/schema-mobile-money";
import { sealSecret } from "../secret-box";
import { listProviderConfigs, type ProviderConfigView, providerRow } from "./config-store";
import { generateSigningKey } from "./http-signatures";
import { journal } from "./journal";

export type SigningKeyResult = { ok: true; config: ProviderConfigView } | { ok: false; error: string };

async function configOf(provider: MobileMoneyProviderId): Promise<ProviderConfigView> {
	const config = (await listProviderConfigs()).find((entry) => entry.provider === provider);
	if (!config) throw new Error("not_configured");
	return config;
}

async function store(provider: MobileMoneyProviderId, keys: StoredSigningKeys, actor: string): Promise<void> {
	await db
		.update(mobileMoneyProviders)
		.set({ signingKeys: keys, updatedBy: actor })
		.where(eq(mobileMoneyProviders.provider, provider));
}

/** Makes a new key pair, pending until confirmed; a pending key not yet confirmed is replaced. */
export async function createSigningKey(provider: MobileMoneyProviderId, actor: string): Promise<SigningKeyResult> {
	if (provider !== "pawapay") return { ok: false, error: "signing_not_supported" };
	const row = await providerRow(provider);
	if (!row) return { ok: false, error: "not_configured" };
	const pair = generateSigningKey();
	const pending = {
		keyId: pair.keyId,
		publicKeyPem: pair.publicKeyPem,
		sealedPrivateKey: sealSecret(pair.privateKeyPem),
		createdAt: new Date().toISOString(),
	};
	await store(provider, { active: row.signingKeys?.active ?? null, pending }, actor);
	await journal({
		kind: "signing_key_created",
		actor,
		provider,
		detail: { keyId: pair.keyId, replacedPending: row.signingKeys?.pending?.keyId ?? null },
	});
	return { ok: true, config: await configOf(provider) };
}

/** The administrator added the pending key in pawaPay: requests are signed with it from now on. */
export async function confirmSigningKey(
	provider: MobileMoneyProviderId,
	keyId: string,
	actor: string,
): Promise<SigningKeyResult> {
	const row = await providerRow(provider);
	const pending = row?.signingKeys?.pending;
	if (!row || !pending || pending.keyId !== keyId) return { ok: false, error: "no_pending_key" };
	const before = row.signingKeys?.active?.keyId ?? null;
	await store(provider, { active: pending, pending: null }, actor);
	await journal({ kind: "signing_key_activated", actor, provider, detail: { before, after: pending.keyId } });
	return { ok: true, config: await configOf(provider) };
}

/** Stops signing (or drops a pending key): for a key removed from the pawaPay dashboard. */
export async function removeSigningKey(
	provider: MobileMoneyProviderId,
	which: "active" | "pending",
	actor: string,
): Promise<SigningKeyResult> {
	const row = await providerRow(provider);
	const keys = row?.signingKeys;
	const removed = keys?.[which];
	if (!row || !keys || !removed) return { ok: false, error: "no_key" };
	await store(provider, { ...keys, [which]: null }, actor);
	await journal({ kind: "signing_key_removed", actor, provider, detail: { which, keyId: removed.keyId } });
	return { ok: true, config: await configOf(provider) };
}
