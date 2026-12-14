/**
 * A full BETTER_AUTH_SECRET rotation of better-auth's own encrypted data:
 * written under the old secret, rewritten by reseal during the rotation, then
 * read with the previous secret gone, as the rotate-secret deploy step leaves it.
 */
import { randomUUID } from "node:crypto";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { betterAuthKeyConfig } from "../auth/secrets";
import { db } from "../db/db";
import { jwks, twoFactor, user } from "../db/schema-auth";

const OLD = "rotation-old-secret-rotation-old-secret-01";
const NEW = "rotation-new-secret-rotation-new-secret-02";
const TAG_CHARS = 8;
const tag = randomUUID().slice(0, TAG_CHARS);
const USER_ID = `reseal-${tag}`;

vi.stubEnv("APP_URL", "http://localhost:3000");
vi.stubEnv("DEPLOYMENT_MODE", "local");
vi.stubEnv("BETTER_AUTH_SECRET", OLD);
vi.stubEnv("BETTER_AUTH_SECRET_PREVIOUS", "");

const { createAuth } = await import("../auth/server");
const { resealAllSecrets } = await import("./reseal");

afterAll(async () => {
	await db.delete(user).where(eq(user.id, USER_ID));
	vi.unstubAllEnvs();
});

describe("rotating BETTER_AUTH_SECRET", () => {
	it("rewrites the MCP signing key and the TOTP secret, which stay readable once the previous secret is removed", async () => {
		// The signing key in use is the latest one: start from none, so it is the one made here.
		await db.delete(jwks);
		await createAuth().api.signJWT({ body: { payload: { sub: "before" } } });
		await db.insert(user).values({
			id: USER_ID,
			name: "reseal",
			email: `${USER_ID}@example.com`,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await db.insert(twoFactor).values({
			id: `tf-${tag}`,
			userId: USER_ID,
			secret: await symmetricEncrypt({ key: betterAuthKeyConfig(), data: "totp-secret" }),
			backupCodes: await symmetricEncrypt({ key: betterAuthKeyConfig(), data: '["aaaaa-bbbbb"]' }),
		});

		vi.stubEnv("BETTER_AUTH_SECRET", NEW);
		vi.stubEnv("BETTER_AUTH_SECRET_PREVIOUS", OLD);
		const reports = await resealAllSecrets();
		const report = (column: string) => reports.find((entry) => entry.column === column);
		expect(report("jwks.private_key")).toMatchObject({ total: 1, resealed: 1, unreadable: 0 });
		expect(report("two_factor.secret")).toMatchObject({ resealed: 1, unreadable: 0 });
		const again = await resealAllSecrets();
		expect(again.find((entry) => entry.column === "jwks.private_key")).toMatchObject({ resealed: 0, unreadable: 0 });

		vi.stubEnv("BETTER_AUTH_SECRET_PREVIOUS", "");
		const signed = await createAuth().api.signJWT({ body: { payload: { sub: "after" } } });
		expect(signed.token).toBeTruthy();
		expect(await db.select({ id: jwks.id }).from(jwks)).toHaveLength(1);
		const [row] = await db.select().from(twoFactor).where(eq(twoFactor.userId, USER_ID));
		expect(await symmetricDecrypt({ key: betterAuthKeyConfig(), data: row?.secret ?? "" })).toBe("totp-secret");
	});
});
