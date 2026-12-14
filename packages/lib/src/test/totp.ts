/** For tests: the code an authenticator app would show now (RFC 6238), from the user's stored TOTP secret. */
import { createHmac } from "node:crypto";
import { symmetricDecrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { betterAuthKeyConfig } from "../auth/secrets";
import { db } from "../db/db";
import { twoFactor } from "../db/schema-auth";

const DIGITS = 6;
const PERIOD_MS = 30_000;
const COUNTER_BYTES = 8;
const LOW_NIBBLE = 0xf;
const DROP_SIGN = 0x7fffffff;
const DECIMAL = 10;

function totp(secret: string, now = Date.now()): string {
	const counter = Buffer.alloc(COUNTER_BYTES);
	counter.writeBigUInt64BE(BigInt(Math.floor(now / PERIOD_MS)));
	const digest = createHmac("sha1", Buffer.from(secret, "utf8")).update(counter).digest();
	const offset = (digest[digest.length - 1] ?? 0) & LOW_NIBBLE;
	const value = (digest.readUInt32BE(offset) & DROP_SIGN) % DECIMAL ** DIGITS;
	return value.toString().padStart(DIGITS, "0");
}

export async function currentTotpCode(userId: string): Promise<string> {
	const [row] = await db.select({ secret: twoFactor.secret }).from(twoFactor).where(eq(twoFactor.userId, userId));
	if (!row) throw new Error("No second factor for this user");
	return totp(await symmetricDecrypt({ key: betterAuthKeyConfig(), data: row.secret }));
}
