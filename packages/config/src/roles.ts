/** Dependency-free so the billing page, Stripe authorization and dunning emails can share it. */

/** Our provisioning writes "admin"; better-auth's own org creation writes "owner". */
export const ORG_ADMIN_ROLES: readonly string[] = ["admin", "owner"];

export function isOrgAdminRole(role: string | null | undefined): boolean {
	return role != null && ORG_ADMIN_ROLES.includes(role);
}

/** An agency's customer: reads the brands it was given, changes nothing. */
export const CLIENT_ROLE = "client";

export function isClientRole(role: string | null | undefined): boolean {
	return role === CLIENT_ROLE;
}

/** Roles an admin may give when inviting someone. */
export const INVITABLE_ROLES = ["member", "admin", CLIENT_ROLE] as const;

/**
 * Every plan promises unlimited seats; this only stops runaway scripts.
 * better-auth would otherwise cap an organization at 100 members.
 */
export const MAX_ORG_MEMBERS = 5_000;
export const MAX_PENDING_INVITATIONS = 500;
