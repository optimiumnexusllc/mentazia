/**
 * The second half of a secret rotation: every stored secret is rewritten under
 * the current BETTER_AUTH_SECRET, after which BETTER_AUTH_SECRET_PREVIOUS can
 * go. Values that no listed secret opens are counted, never overwritten.
 */

import { parseEnvelope, symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { eq, isNotNull } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { betterAuthKeyConfig } from "../auth/secrets";
import { db } from "../db/db";
import { jwks, twoFactor } from "../db/schema-auth";
import type { StoredSigningKey, StoredSigningKeys } from "../db/schema-mobile-money";
import { mobileMoneyProviders } from "../db/schema-mobile-money";
import { SEALED_COLUMNS } from "../sealed-columns";
import { SEALED } from "../sealed-contexts";
import { needsReseal, resealSecret } from "../secret-box";
import { recordSecurityEvent } from "./audit";

export interface ResealReport {
	column: string;
	total: number;
	resealed: number;
	unreadable: number;
}

function emptyReport(column: string): ResealReport {
	return { column, total: 0, resealed: 0, unreadable: 0 };
}

function tally(report: ResealReport, outcome: "kept" | "resealed" | "unreadable"): ResealReport {
	return {
		...report,
		total: report.total + 1,
		resealed: report.resealed + (outcome === "resealed" ? 1 : 0),
		unreadable: report.unreadable + (outcome === "unreadable" ? 1 : 0),
	};
}

/** `key` is the column's property on the table object, which is what `set` takes. */
async function resealColumn(
	table: PgTable,
	key: string,
	column: PgColumn,
	context: string,
	label: string,
): Promise<ResealReport> {
	const rows = (await db.select({ value: column }).from(table).where(isNotNull(column))) as { value: string }[];
	return rows.reduce<Promise<ResealReport>>(
		async (previous, { value }) => {
			const report = await previous;
			if (!needsReseal(value)) return tally(report, "kept");
			const next = resealSecret(value, { context });
			if (next === null) return tally(report, "unreadable");
			// Keyed on the old value, which is unique (random IV), so no primary key is needed.
			await db
				.update(table)
				.set({ [key]: next } as never)
				.where(eq(column, value));
			return tally(report, "resealed");
		},
		Promise.resolve(emptyReport(label)),
	);
}

function resealSigningKey(key: StoredSigningKey | null): {
	key: StoredSigningKey | null;
	outcome: "kept" | "resealed" | "unreadable";
} {
	if (!key || !needsReseal(key.sealedPrivateKey)) return { key, outcome: "kept" };
	const next = resealSecret(key.sealedPrivateKey, SEALED.mobileMoneySigningKey);
	return next === null
		? { key, outcome: "unreadable" }
		: { key: { ...key, sealedPrivateKey: next }, outcome: "resealed" };
}

async function resealSigningKeys(): Promise<ResealReport> {
	const rows = await db
		.select({ provider: mobileMoneyProviders.provider, signingKeys: mobileMoneyProviders.signingKeys })
		.from(mobileMoneyProviders);
	return rows.reduce<Promise<ResealReport>>(
		async (previous, row) => {
			const report = await previous;
			const keys = row.signingKeys as StoredSigningKeys | null;
			if (!keys) return report;
			const active = resealSigningKey(keys.active);
			const pending = resealSigningKey(keys.pending);
			const outcomes = [keys.active ? active.outcome : null, keys.pending ? pending.outcome : null].filter(
				(outcome): outcome is "kept" | "resealed" | "unreadable" => outcome !== null,
			);
			if (outcomes.includes("resealed")) {
				await db
					.update(mobileMoneyProviders)
					.set({ signingKeys: { active: active.key, pending: pending.key } })
					.where(eq(mobileMoneyProviders.provider, row.provider));
			}
			return outcomes.reduce(tally, report);
		},
		Promise.resolve(emptyReport("mobile_money_providers.signing_keys")),
	);
}

type KeyConfig = ReturnType<typeof betterAuthKeyConfig>;

/** How a column wraps better-auth's ciphertext; null for a value that holds no ciphertext. */
interface StoredCipher {
	unwrap: (stored: string) => string | null;
	wrap: (cipher: string) => string;
}

const BARE: StoredCipher = { unwrap: (stored) => stored, wrap: (cipher) => cipher };

/** The JWT plugin stores the encrypted private key as a JSON string literal, and JSON.parses it before decrypting. */
const JSON_STRING: StoredCipher = {
	unwrap: (stored) => {
		try {
			const parsed: unknown = JSON.parse(stored);
			return typeof parsed === "string" ? parsed : null;
		} catch {
			return null;
		}
	},
	wrap: (cipher) => JSON.stringify(cipher),
};

function isCurrentEnvelope(value: string, key: KeyConfig): boolean {
	if (typeof key === "string") return true;
	return parseEnvelope(value)?.version === key.currentVersion;
}

async function reencrypt(value: string, key: KeyConfig): Promise<string | null> {
	try {
		const plain = await symmetricDecrypt({ key, data: value });
		return await symmetricEncrypt({ key, data: plain });
	} catch {
		return null;
	}
}

/** better-auth's own encrypted columns: TOTP secrets, backup codes and the signing keys of MCP tokens. */
async function resealBetterAuthColumn(
	table: PgTable,
	key: string,
	column: PgColumn,
	label: string,
	stored: StoredCipher = BARE,
): Promise<ResealReport> {
	const keyConfig = betterAuthKeyConfig();
	const rows = (await db.select({ value: column }).from(table).where(isNotNull(column))) as { value: string }[];
	return rows.reduce<Promise<ResealReport>>(
		async (previous, { value }) => {
			const report = await previous;
			const cipher = stored.unwrap(value);
			if (cipher === null) return tally(report, "unreadable");
			if (isCurrentEnvelope(cipher, keyConfig)) return tally(report, "kept");
			const next = await reencrypt(cipher, keyConfig);
			if (next === null) return tally(report, "unreadable");
			await db
				.update(table)
				.set({ [key]: stored.wrap(next) } as never)
				.where(eq(column, value));
			return tally(report, "resealed");
		},
		Promise.resolve(emptyReport(label)),
	);
}

export async function resealAllSecrets(): Promise<ResealReport[]> {
	const reports = await SEALED_COLUMNS.reduce<Promise<ResealReport[]>>(async (previous, entry) => {
		const done = await previous;
		const column = (entry.table as unknown as Record<string, PgColumn>)[entry.column];
		if (!column) return done;
		return [
			...done,
			await resealColumn(entry.table, entry.column, column, entry.context, `${entry.context} (${entry.column})`),
		];
	}, Promise.resolve([]));
	const extra = [
		await resealSigningKeys(),
		await resealBetterAuthColumn(twoFactor, "secret", twoFactor.secret, "two_factor.secret"),
		await resealBetterAuthColumn(twoFactor, "backupCodes", twoFactor.backupCodes, "two_factor.backup_codes"),
		await resealBetterAuthColumn(jwks, "privateKey", jwks.privateKey, "jwks.private_key", JSON_STRING),
	];
	const all = [...reports, ...extra];
	await recordSecurityEvent({
		action: "secrets.resealed",
		details: {
			resealed: all.reduce((sum, report) => sum + report.resealed, 0),
			unreadable: all.reduce((sum, report) => sum + report.unreadable, 0),
		},
	});
	return all;
}
