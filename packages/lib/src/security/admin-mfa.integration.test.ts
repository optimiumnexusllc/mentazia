/** The operator's reset of a lost second factor, for an account presumed compromised. */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "../db/db";
import { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken, twoFactor, user } from "../db/schema-auth";
import { resetTwoFactorByEmail } from "./admin-mfa";

const TAG_CHARS = 8;
const HOUR_MS = 3_600_000;
const tag = randomUUID().slice(0, TAG_CHARS);
const USER_ID = `reset-${tag}`;
const CLIENT_ID = `client-${tag}`;

afterAll(async () => {
	await db.delete(oauthClient).where(eq(oauthClient.clientId, CLIENT_ID));
	await db.delete(user).where(eq(user.id, USER_ID));
});

describe("resetting an account's second factor", () => {
	it("also takes away every MCP authorization the account gave", async () => {
		const now = new Date();
		const later = new Date(now.getTime() + HOUR_MS);
		await db.insert(user).values({
			id: USER_ID,
			name: "reset",
			email: `${USER_ID}@example.com`,
			emailVerified: true,
			twoFactorEnabled: true,
			createdAt: now,
			updatedAt: now,
		});
		await db.insert(twoFactor).values({ id: `tf-${tag}`, userId: USER_ID, secret: "s", backupCodes: "c" });
		await db.insert(oauthClient).values({
			id: CLIENT_ID,
			clientId: CLIENT_ID,
			redirectUris: ["http://127.0.0.1/callback"],
			createdAt: now,
			updatedAt: now,
		});
		const scopes = ["openid", "api:write"];
		await db.insert(oauthRefreshToken).values({
			id: `rt-${tag}`,
			token: `rt-${tag}`,
			clientId: CLIENT_ID,
			userId: USER_ID,
			expiresAt: later,
			createdAt: now,
			scopes,
		});
		await db.insert(oauthAccessToken).values({
			id: `at-${tag}`,
			token: `at-${tag}`,
			clientId: CLIENT_ID,
			userId: USER_ID,
			expiresAt: later,
			createdAt: now,
			scopes,
		});
		await db
			.insert(oauthConsent)
			.values({ id: `c-${tag}`, clientId: CLIENT_ID, userId: USER_ID, scopes, createdAt: now, updatedAt: now });

		expect(await resetTwoFactorByEmail(`${USER_ID}@EXAMPLE.com`)).toEqual({ userId: USER_ID });

		const left = await Promise.all([
			db.select().from(oauthRefreshToken).where(eq(oauthRefreshToken.userId, USER_ID)),
			db.select().from(oauthAccessToken).where(eq(oauthAccessToken.userId, USER_ID)),
			db.select().from(oauthConsent).where(eq(oauthConsent.userId, USER_ID)),
			db.select().from(twoFactor).where(eq(twoFactor.userId, USER_ID)),
		]);
		expect(left.map((rows) => rows.length)).toEqual([0, 0, 0, 0]);
	});
});
