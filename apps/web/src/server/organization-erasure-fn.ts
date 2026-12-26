/** The session becomes an ErasureRequester; Stripe and the prompt schedules are wired here, the rules are in the core. */

import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { getDeployment } from "@workspace/deployment";
import { configuredStripeKey, getStripeClient } from "@workspace/deployment/billing/admin";
import { db } from "@workspace/lib/db/db";
import { account } from "@workspace/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { adminStateOf, isAdmin, requirePlatformAdmin } from "@/lib/auth/helpers";
import { auth } from "@/lib/auth/server";
import { AuthenticationRequiredError } from "@/lib/auth/session-errors";
import { removePromptJobScheduler } from "@/lib/job-scheduler";
import { clientAddress } from "./client-address";
import {
	type ErasureDeps,
	type ErasureOutcome,
	type ErasureRequester,
	type ErasureTarget,
	eraseOrganizationAs,
	findErasureTarget,
} from "./organization-erasure-core";

const MAX_PASSWORD = 1024;
const MAX_NAME = 200;

/** An already-deleted subscription is what we want, not an error. */
async function cancelStripeSubscription(stripeSubscriptionId: string): Promise<void> {
	try {
		await getStripeClient().subscriptions.cancel(stripeSubscriptionId);
	} catch (error) {
		if ((error as { code?: string }).code !== "resource_missing") throw error;
	}
}

async function expireCheckoutSessions(stripeCustomerId: string): Promise<void> {
	const stripe = getStripeClient();
	for await (const session of stripe.checkout.sessions.list({ customer: stripeCustomerId, status: "open" })) {
		await stripe.checkout.sessions.expire(session.id);
	}
}

function erasureDeps(): ErasureDeps {
	const features = getDeployment().features;
	const stripe = features.billing && Boolean(configuredStripeKey());
	return {
		selfService: features.canCreateOrganizations,
		cancelStripeSubscription: stripe ? cancelStripeSubscription : null,
		expireCheckoutSessions: stripe ? expireCheckoutSessions : undefined,
		removePromptSchedules: async (promptIds) => {
			await Promise.all(promptIds.map(removePromptJobScheduler));
		},
	};
}

async function hasPasswordCredential(userId: string): Promise<boolean> {
	const [row] = await db
		.select({ id: account.id })
		.from(account)
		.where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
		.limit(1);
	return Boolean(row);
}

/** Read past the cookie cache, so a revoked session or a fresh sign-in counts at once. */
async function currentRequester(): Promise<ErasureRequester> {
	const headers = getRequestHeaders();
	const session = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
	if (!session) throw new AuthenticationRequiredError();
	const sessionRow = session.session as { createdAt: Date | string; impersonatedBy?: string | null };
	return {
		userId: session.user.id,
		email: session.user.email,
		isPlatformAdmin: isAdmin(session) && (await adminStateOf(session)) === "ok",
		impersonated: Boolean(sessionRow.impersonatedBy),
		sessionCreatedAt: new Date(sessionRow.createdAt),
		checkPassword: async (password) => {
			if (!(await hasPasswordCredential(session.user.id))) return "no-credential";
			if (!password) return "absent";
			try {
				await auth.api.verifyPassword({ body: { password }, headers });
				return "ok";
			} catch {
				return "wrong";
			}
		},
		ipAddress: clientAddress(headers),
		userAgent: headers.get("user-agent"),
	};
}

const erasureInput = z.object({
	organizationId: z.string().min(1).max(MAX_NAME),
	confirmation: z.string().max(MAX_NAME),
	password: z.string().max(MAX_PASSWORD).optional(),
});

export const eraseOwnOrganizationFn = createServerFn({ method: "POST" })
	.validator(erasureInput)
	.handler(
		async ({ data }): Promise<ErasureOutcome> =>
			eraseOrganizationAs(await currentRequester(), { ...data, as: "owner" }, erasureDeps()),
	);

export const findOrganizationToEraseFn = createServerFn({ method: "GET" })
	.validator(z.object({ query: z.string().trim().min(1).max(MAX_NAME) }))
	.handler(async ({ data }): Promise<ErasureTarget | null> => {
		await requirePlatformAdmin();
		return findErasureTarget(data.query);
	});

export const eraseOrganizationAsAdminFn = createServerFn({ method: "POST" })
	.validator(erasureInput.omit({ password: true }))
	.handler(async ({ data }): Promise<ErasureOutcome> => {
		await requirePlatformAdmin();
		return eraseOrganizationAs(await currentRequester(), { ...data, as: "platform-admin" }, erasureDeps());
	});
