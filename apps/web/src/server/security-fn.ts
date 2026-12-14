/** The account security page (second factor) and the instance's security log. */

import { createServerFn } from "@tanstack/react-start";
import { db } from "@workspace/lib/db/db";
import { account } from "@workspace/lib/db/schema";
import { type AdminSecurityState, adminTwoFactorRequired, isMfaSession } from "@workspace/lib/security/admin-mfa";
import {
	listSecurityEvents,
	SECURITY_ACTIONS,
	type SecurityEventRow,
	securityRetentionDays,
} from "@workspace/lib/security/audit";
import { type PostureFinding, securityPosture } from "@workspace/lib/security/posture";
import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { adminStateOf, getFreshSession, isAdmin, requirePlatformAdmin } from "@/lib/auth/helpers";
import { AuthenticationRequiredError } from "@/lib/auth/session-errors";
import { MAX_PAGE } from "@/lib/validation-bounds";

export interface AccountSecurity {
	email: string;
	twoFactorEnabled: boolean;
	/** A Google-only account confirms nothing with a password. */
	hasPassword: boolean;
	isAdmin: boolean;
	adminState: AdminSecurityState;
	adminTwoFactorRequired: boolean;
	/** This session passed the second factor, so it may change it. */
	sessionConfirmed: boolean;
}

export const getAccountSecurityFn = createServerFn({ method: "GET" }).handler(async (): Promise<AccountSecurity> => {
	const session = await getFreshSession();
	if (!session) throw new AuthenticationRequiredError();
	const [credential] = await db
		.select({ id: account.id })
		.from(account)
		.where(and(eq(account.userId, session.user.id), eq(account.providerId, "credential"), isNotNull(account.password)))
		.limit(1);
	return {
		email: session.user.email,
		twoFactorEnabled: (session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled === true,
		hasPassword: Boolean(credential),
		isAdmin: isAdmin(session),
		adminState: await adminStateOf(session),
		adminTwoFactorRequired: adminTwoFactorRequired(),
		sessionConfirmed: await isMfaSession(session.session.id),
	};
});

const PAGE_SIZE = 50;
const MAX_SEARCH = 200;

export interface SecurityLogPage {
	events: Array<Omit<SecurityEventRow, "createdAt"> & { createdAt: string }>;
	hasMore: boolean;
	pageSize: number;
	actions: readonly string[];
	retentionDays: number;
	posture: PostureFinding[];
}

export const listSecurityEventsFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			action: z.enum(SECURITY_ACTIONS).optional(),
			outcome: z.enum(["success", "failure"]).optional(),
			search: z.string().trim().max(MAX_SEARCH).optional(),
			page: z.number().int().min(0).max(MAX_PAGE).default(0),
		}),
	)
	.handler(async ({ data }): Promise<SecurityLogPage> => {
		await requirePlatformAdmin();
		const { events, hasMore } = await listSecurityEvents({ ...data, pageSize: PAGE_SIZE });
		return {
			events: events.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })),
			hasMore,
			pageSize: PAGE_SIZE,
			actions: SECURITY_ACTIONS,
			retentionDays: securityRetentionDays(),
			posture: securityPosture(),
		};
	});
