import { createServerFn } from "@tanstack/react-start";
import type { AdminSecurityState } from "@workspace/lib/security/admin-mfa";
import { adminStateOf, getAuthSession, hasReportAccess, isAdmin } from "@/lib/auth/helpers";
import { rememberLocaleOnce } from "@/server/notifications";

export interface Viewer {
	session: NonNullable<Awaited<ReturnType<typeof getAuthSession>>>;
	isAdmin: boolean;
	/** For an admin: whether the console opens, or the second factor must be set up or confirmed first. */
	adminSecurity: AdminSecurityState;
	hasReportAccess: boolean;
	impersonating: boolean;
}

export const getViewerFn = createServerFn({ method: "GET" }).handler(async (): Promise<Viewer | null> => {
	const session = await getAuthSession();
	if (!session) return null;
	// customSession's return type drops the fields other plugins add to the session.
	const { impersonatedBy } = session.session as { impersonatedBy?: string | null };
	// So e-mails sent later by the worker speak the language this person first used the app in.
	if (!impersonatedBy) void rememberLocaleOnce(session.user.id).catch(() => undefined);
	return {
		session,
		isAdmin: isAdmin(session),
		adminSecurity: isAdmin(session) ? await adminStateOf(session) : "not-admin",
		hasReportAccess: hasReportAccess(session),
		impersonating: Boolean(impersonatedBy),
	};
});
