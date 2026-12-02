/**
 * Maintenance mode for /admin/maintenance (administrators only), and the
 * notice shown to signed-in users: a banner before a scheduled maintenance,
 * and a reminder to administrators while it is on.
 */

import { createServerFn } from "@tanstack/react-start";
import { BRAND } from "@workspace/config/brand";
import { getLocale } from "@workspace/i18n";
import {
	isMaintenanceActive,
	MAINTENANCE_MESSAGE_MAX,
	type MaintenanceSettings,
	maintenanceMessage,
	maintenancePageHtml,
	upcomingMaintenance,
} from "@workspace/lib/maintenance";
import { cachedMaintenance, readMaintenance, writeMaintenance } from "@workspace/lib/maintenance/store";
import { z } from "zod";
import { getAuthSession, isAdmin, requireAuthSession } from "@/lib/auth/helpers";

async function requireAdmin() {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return session;
}

export interface MaintenanceView {
	enabled: boolean;
	scope: "app" | "all";
	messageFr: string;
	messageEn: string;
	startsAt: string | null;
	endsAt: string | null;
	active: boolean;
	updatedBy: string;
	updatedAt: string | null;
}

export const getMaintenanceAdminFn = createServerFn({ method: "GET" }).handler(async (): Promise<MaintenanceView> => {
	await requireAdmin();
	const stored = await readMaintenance();
	return {
		enabled: stored.enabled,
		scope: stored.scope,
		messageFr: stored.messageFr,
		messageEn: stored.messageEn,
		startsAt: stored.startsAt?.toISOString() ?? null,
		endsAt: stored.endsAt?.toISOString() ?? null,
		active: isMaintenanceActive(stored, new Date()),
		updatedBy: stored.updatedBy,
		updatedAt: stored.updatedAt?.toISOString() ?? null,
	};
});

const isoDate = z
	.string()
	.datetime({ offset: true })
	.nullable()
	.transform((value) => (value ? new Date(value) : null));

const settingsSchema = z
	.object({
		enabled: z.boolean(),
		scope: z.enum(["app", "all"]),
		messageFr: z.string().max(MAINTENANCE_MESSAGE_MAX),
		messageEn: z.string().max(MAINTENANCE_MESSAGE_MAX),
		startsAt: isoDate,
		endsAt: isoDate,
	})
	.refine((value) => !value.startsAt || !value.endsAt || value.endsAt > value.startsAt, {
		message: "La fin doit être après le début.",
		path: ["endsAt"],
	});

export const saveMaintenanceFn = createServerFn({ method: "POST" })
	.validator(settingsSchema)
	.handler(async ({ data }) => {
		const session = await requireAdmin();
		const saved = await writeMaintenance(data, session.user.email ?? session.user.id);
		return { active: isMaintenanceActive(saved, new Date()) };
	});

/** The maintenance page for the settings being edited, before they are saved. */
export const previewMaintenanceFn = createServerFn({ method: "POST" })
	.validator(z.object({ settings: settingsSchema, locale: z.enum(["fr", "en"]) }))
	.handler(async ({ data }) => {
		await requireAdmin();
		const settings: MaintenanceSettings = { ...data.settings, enabled: true };
		return maintenancePageHtml({
			settings,
			locale: data.locale,
			now: new Date(),
			contactEmail: BRAND.supportEmail,
			autoReload: false,
		});
	});

export type MaintenanceNotice =
	| { kind: "active"; message: string; endsAt: string | null }
	| { kind: "upcoming"; message: string; startsAt: string; endsAt: string | null }
	| null;

export const getMaintenanceNoticeFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<MaintenanceNotice> => {
		const session = await getAuthSession();
		if (!session) return null;
		const settings = await cachedMaintenance();
		const now = new Date();
		const locale = getLocale() === "en" ? "en" : "fr";
		const endsAt = settings.endsAt?.toISOString() ?? null;
		// Only administrators get past the maintenance page, so only they can see this one.
		if (isMaintenanceActive(settings, now)) {
			return isAdmin(session) ? { kind: "active", message: maintenanceMessage(settings, locale), endsAt } : null;
		}
		const startsAt = upcomingMaintenance(settings, now);
		return startsAt
			? { kind: "upcoming", message: maintenanceMessage(settings, locale), startsAt: startsAt.toISOString(), endsAt }
			: null;
	},
);
