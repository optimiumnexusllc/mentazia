/** Server-function wrappers, kept apart so the browser graph never pulls in the database code. */
import { createServerFn } from "@tanstack/react-start";
import type { DigestRunResult } from "@workspace/deployment/digest";
import { LOCALES } from "@workspace/i18n";
import { z } from "zod";
import { getAuthSession, requireAuthSession } from "@/lib/auth/helpers";
import {
	type NotificationSettings,
	readNotificationSettings,
	sendDigestPreview,
	writeNotificationSettings,
} from "@/server/notifications";

export const getNotificationSettingsFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<NotificationSettings> => {
		const session = await requireAuthSession();
		return await readNotificationSettings(session.user.id);
	},
);

export const updateNotificationSettingsFn = createServerFn({ method: "POST" })
	.validator(z.object({ weeklyDigest: z.boolean() }))
	.handler(async ({ data }): Promise<NotificationSettings> => {
		const session = await requireAuthSession();
		await writeNotificationSettings(session.user.id, { weeklyDigest: data.weeklyDigest });
		return await readNotificationSettings(session.user.id);
	});

/** Called on every language switch; a signed-out visitor has nothing to save, which is not an error. */
export const saveLocalePreferenceFn = createServerFn({ method: "POST" })
	.validator(z.object({ locale: z.enum(LOCALES) }))
	.handler(async ({ data }): Promise<{ saved: boolean }> => {
		const session = await getAuthSession();
		if (!session) return { saved: false };
		await writeNotificationSettings(session.user.id, { locale: data.locale });
		return { saved: true };
	});

export const sendDigestPreviewFn = createServerFn({ method: "POST" }).handler(async (): Promise<DigestRunResult> => {
	const session = await requireAuthSession();
	return await sendDigestPreview(session.user.id);
});

const tokenInput = z.object({ token: z.string().min(10).max(500), subscribe: z.boolean() });

/** The footer link's confirmation page: the signed token stands in for a session. */
export const setDigestByTokenFn = createServerFn({ method: "POST" })
	.validator(tokenInput)
	.handler(async ({ data }): Promise<{ ok: boolean }> => {
		const { verifyEmailToken } = await import("@workspace/lib/digest/token");
		const userId = verifyEmailToken("unsubscribe-digest", data.token);
		if (!userId) return { ok: false };
		if (data.subscribe) {
			await writeNotificationSettings(userId, { weeklyDigest: true });
			return { ok: true };
		}
		const { unsubscribeFromDigest } = await import("@workspace/deployment/digest");
		return { ok: await unsubscribeFromDigest(userId) };
	});
