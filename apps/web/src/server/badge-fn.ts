/** Server-function wrappers for the GEO badge. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { canManageBrand } from "@/lib/auth/brand-admin";
import { requireBrandAdmin, requireBrandSession, requireBrandWrite } from "@/lib/auth/helpers";
import {
	type BadgeSettings,
	type PublicBadge,
	readBadgeSettings,
	readPublicBadge,
	recordQrScan,
	refreshBadge,
	rotateBadgeToken,
	setBadgeEnabled,
} from "@/server/badge";

const brandInput = z.object({ brandId: z.string().min(1) });

/** Publishing the badge or changing its public link reaches outside Mentazia: org admins only. */
export type BadgeSettingsView = BadgeSettings & { canManage: boolean };

export const getBadgeSettingsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<BadgeSettingsView> => {
		const session = await requireBrandSession(data.brandId);
		const [settings, canManage] = await Promise.all([
			readBadgeSettings(data.brandId),
			canManageBrand(session.user.id, data.brandId),
		]);
		return { ...settings, canManage };
	});

export const setBadgeEnabledFn = createServerFn({ method: "POST" })
	.validator(brandInput.extend({ enabled: z.boolean() }))
	.handler(async ({ data }): Promise<BadgeSettingsView> => {
		await requireBrandAdmin(data.brandId);
		return { ...(await setBadgeEnabled(data.brandId, data.enabled)), canManage: true };
	});

export const refreshBadgeFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<BadgeSettingsView> => {
		const session = await requireBrandWrite(data.brandId);
		await refreshBadge(data.brandId);
		const [settings, canManage] = await Promise.all([
			readBadgeSettings(data.brandId),
			canManageBrand(session.user.id, data.brandId),
		]);
		return { ...settings, canManage };
	});

export const rotateBadgeTokenFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<BadgeSettingsView> => {
		await requireBrandAdmin(data.brandId);
		return { ...(await rotateBadgeToken(data.brandId)), canManage: true };
	});

export const getPublicBadgeFn = createServerFn({ method: "GET" })
	.validator(z.object({ token: z.string().max(80), source: z.enum(["qr"]).optional() }))
	.handler(async ({ data }): Promise<PublicBadge | null> => {
		const badge = await readPublicBadge(data.token);
		if (badge && data.source === "qr") await recordQrScan(data.token).catch(() => undefined);
		return badge;
	});
