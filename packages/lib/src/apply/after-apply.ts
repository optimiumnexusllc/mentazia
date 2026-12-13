/**
 * The check run right after an apply. Some changes cannot be seen yet: the
 * edge interceptor keeps its manifest up to a minute, and a staged Webflow
 * publish or an open GitHub pull request goes live later. Reading the page
 * then would report "missing" for a change that is fine, so the check says it
 * is deferred instead and the admin checks again later.
 */

import { tl } from "@workspace/i18n";
import { and, eq } from "drizzle-orm";
import { db } from "../db/db";
import { geoKitAssets } from "../db/schema-kit";
import { MANIFEST_TTL_SECONDS } from "../edge/manifest";
import { type ServiceDeps, verifyApplied } from "./service";
import type { Verification } from "./verify";

type Deferral = "edge" | "pending";

function deferredNote(reason: Deferral): string {
	if (reason === "edge") {
		return tl(
			`Appliqué. L’intercepteur relit les changements toutes les ${MANIFEST_TTL_SECONDS} secondes : vérifiez dans une minute.`,
			`Applied. The interceptor reads changes every ${MANIFEST_TTL_SECONDS} seconds: check again in a minute.`,
		);
	}
	return tl(
		"En attente de publication sur le site (publication programmée ou demande de fusion) : vérifiez une fois en ligne.",
		"Waiting to go live on the site (scheduled publish or pull request): check again once it is live.",
	);
}

async function deferral(brandId: string, assetId: string): Promise<Deferral | null> {
	const [row] = await db
		.select({ status: geoKitAssets.status, revertData: geoKitAssets.revertData })
		.from(geoKitAssets)
		.where(and(eq(geoKitAssets.id, assetId), eq(geoKitAssets.brandId, brandId)))
		.limit(1);
	const data = row?.status === "applied" ? (row.revertData as Record<string, unknown> | null) : null;
	if (!data) return null;
	if (data.channel === "edge") return "edge";
	const answer = data.answer as Record<string, unknown> | null | undefined;
	return answer?.status === "pending" ? "pending" : null;
}

/** The public check after an apply, or a "skipped" result saying when to check, for a change not visible yet. */
export async function verifyAfterApply(
	brandId: string,
	assetId: string,
	options: { readonly actorUserId: string | null; readonly now?: () => Date },
	deps: ServiceDeps = {},
): Promise<Verification> {
	const reason = await deferral(brandId, assetId);
	if (!reason) return verifyApplied(brandId, assetId, { actorUserId: options.actorUserId }, deps);
	return {
		status: "skipped",
		url: null,
		checks: [],
		note: deferredNote(reason),
		checkedAt: (options.now ?? (() => new Date()))().toISOString(),
	};
}
