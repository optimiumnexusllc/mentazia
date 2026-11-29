/** Server-function wrappers for the GEO badge. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireBrandSession } from "@/lib/auth/helpers";
import {
	type BadgeSettings,
	type PublicBadge,
	readBadgeSettings,
	readPublicBadge,
	refreshBadge,
	rotateBadgeToken,
	setBadgeEnabled,
} from "@/server/badge";

const brandInput = z.object({ brandId: z.string().min(1) });

export const getBadgeSettingsFn = createServerFn({ method: "GET" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<BadgeSettings> => {
		await requireBrandSession(data.brandId);
		return await readBadgeSettings(data.brandId);
	});

export const setBadgeEnabledFn = createServerFn({ method: "POST" })
	.validator(brandInput.extend({ enabled: z.boolean() }))
	.handler(async ({ data }): Promise<BadgeSettings> => {
		await requireBrandSession(data.brandId);
		return await setBadgeEnabled(data.brandId, data.enabled);
	});

export const refreshBadgeFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<BadgeSettings> => {
		await requireBrandSession(data.brandId);
		await refreshBadge(data.brandId);
		return await readBadgeSettings(data.brandId);
	});

export const rotateBadgeTokenFn = createServerFn({ method: "POST" })
	.validator(brandInput)
	.handler(async ({ data }): Promise<BadgeSettings> => {
		await requireBrandSession(data.brandId);
		return await rotateBadgeToken(data.brandId);
	});

export const getPublicBadgeFn = createServerFn({ method: "GET" })
	.validator(z.object({ token: z.string().max(80) }))
	.handler(async ({ data }): Promise<PublicBadge | null> => await readPublicBadge(data.token));
