/**
 * Plan changes go through the Stripe customer portal (@better-auth/stripe opens a `subscription_update_confirm`
 * flow), which prorates as its default configuration says. A configuration created without it defaults to no
 * proration at all, and the new plan's rights apply at once: an upgrade would be free until the next renewal.
 * The catalog sync therefore requires immediate invoicing of the difference on the default configuration.
 */

import type Stripe from "stripe";

export const PORTAL_PRORATION = "always_invoice";

export type PortalClient = {
	billingPortal: { configurations: Pick<Stripe["billingPortal"]["configurations"], "list" | "update"> };
};

export type PortalState =
	| { status: "ok"; configurationId: string }
	| { status: "proration"; configurationId: string; proration: string | null }
	/** Stripe has no default configuration until one is saved in the dashboard; the portal refuses to open. */
	| { status: "missing" }
	| { status: "unreadable"; message: string };

export async function readPortalState(client: PortalClient): Promise<PortalState> {
	try {
		const list = await client.billingPortal.configurations.list({ is_default: true, limit: 1 });
		const configuration = list.data[0];
		if (!configuration) return { status: "missing" };
		const proration = configuration.features.subscription_update?.proration_behavior ?? null;
		return proration === PORTAL_PRORATION
			? { status: "ok", configurationId: configuration.id }
			: { status: "proration", configurationId: configuration.id, proration };
	} catch (error) {
		return { status: "unreadable", message: error instanceof Error ? error.message : String(error) };
	}
}

export async function requireImmediatePortalProration(
	client: PortalClient,
	configurationId: string,
	options: { idempotencyKey: string },
): Promise<string> {
	await client.billingPortal.configurations.update(
		configurationId,
		{ features: { subscription_update: { proration_behavior: PORTAL_PRORATION } } },
		options,
	);
	return configurationId;
}
