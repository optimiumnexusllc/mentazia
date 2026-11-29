import { type DigestRunResult, runWeeklyDigest } from "@workspace/deployment/digest";
import { getLocale, isLocale, type Locale, tl } from "@workspace/i18n";
import { db } from "@workspace/lib/db/db";
import { notificationPreferences } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";

export interface NotificationSettings {
	weeklyDigest: boolean;
	locale: Locale;
	lastDigestAt: string | null;
	/** False when this deployment can't send e-mail (no Resend key), so the page can say so. */
	emailConfigured: boolean;
}

export function emailConfigured(env: Record<string, string | undefined> = process.env): boolean {
	const mode = env.DEPLOYMENT_MODE ?? "local";
	if (mode === "demo" || mode === "whitelabel") return false;
	return Boolean(env.RESEND_API_KEY && env.RESEND_FROM_EMAIL);
}

export async function readNotificationSettings(userId: string): Promise<NotificationSettings> {
	const [row] = await db
		.select()
		.from(notificationPreferences)
		.where(eq(notificationPreferences.userId, userId))
		.limit(1);
	return {
		weeklyDigest: row?.weeklyDigest ?? true,
		locale: row && isLocale(row.locale) ? row.locale : "fr",
		lastDigestAt: row?.lastDigestAt?.toISOString() ?? null,
		emailConfigured: emailConfigured(),
	};
}

export async function writeNotificationSettings(
	userId: string,
	changes: { weeklyDigest?: boolean; locale?: Locale },
): Promise<void> {
	if (changes.weeklyDigest === undefined && changes.locale === undefined) return;
	await db
		.insert(notificationPreferences)
		.values({ userId, ...changes })
		.onConflictDoUpdate({ target: notificationPreferences.userId, set: changes });
}

const remembered = new Set<string>();

/**
 * Records the request's language for a user with no preferences yet; an explicit
 * choice later (the language switcher) overwrites it. Once per user per process.
 */
export async function rememberLocaleOnce(userId: string): Promise<void> {
	if (remembered.has(userId)) return;
	remembered.add(userId);
	await db.insert(notificationPreferences).values({ userId, locale: getLocale() }).onConflictDoNothing();
}

/** Sends this week's digest to the caller now, whatever their settings, so they can see what it looks like. */
export async function sendDigestPreview(userId: string): Promise<DigestRunResult> {
	if (!emailConfigured()) {
		throw new Error(
			tl(
				"L’envoi d’e-mails n’est pas configuré sur ce serveur (RESEND_API_KEY et RESEND_FROM_EMAIL).",
				"E-mail isn’t configured on this server (RESEND_API_KEY and RESEND_FROM_EMAIL).",
			),
		);
	}
	const result = await runWeeklyDigest({ onlyUserId: userId });
	if (result.brands === 0) {
		throw new Error(
			tl(
				"Rien à envoyer pour l’instant : aucune de vos marques n’a encore de réponses IA analysées sur les 14 derniers jours.",
				"Nothing to send yet: none of your brands has analyzed AI answers in the last 14 days.",
			),
		);
	}
	return result;
}
