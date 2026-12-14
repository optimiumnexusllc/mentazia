/** The daily security pass: expiry reminders for API keys, then the audit log's retention. */

import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { getEnv } from "@workspace/config/env";
import { db } from "@workspace/lib/db/db";
import { organization } from "@workspace/lib/db/schema";
import {
	type ExpiringKey,
	keysDueForReminder,
	markReminderSent,
	reminderRecipients,
} from "@workspace/lib/security/api-key-owners";
import { purgeSecurityEvents, recordSecurityEvent } from "@workspace/lib/security/audit";
import { eq } from "drizzle-orm";
import type { EmailContent } from "./email-templates";
import { apiKeyExpiryEmail } from "./email-templates";

type Send = (to: string, content: EmailContent) => Promise<void>;

async function remind(key: ExpiringKey, send: Send, appUrl: string): Promise<boolean> {
	const [org] = await db
		.select({ name: organization.name, slug: organization.slug })
		.from(organization)
		.where(eq(organization.id, key.organizationId))
		.limit(1);
	const recipients = org ? await reminderRecipients(key) : [];
	if (!org || recipients.length === 0) return false;
	const content = apiKeyExpiryEmail({
		keyName: key.name ?? "—",
		orgName: org.name,
		expiresOn: key.expiresAt.toISOString().slice(0, "yyyy-mm-dd".length),
		url: `${appUrl}/app/org/${org.slug}/settings/api-keys`,
	});
	await Promise.all(recipients.map((to) => send(to, content)));
	await markReminderSent(key.keyId);
	await recordSecurityEvent({
		action: "api_key.expiry_reminder_sent",
		organizationId: key.organizationId,
		targetType: "api_key",
		targetId: key.keyId,
		targetLabel: key.name,
		details: { recipients: recipients.length },
	});
	return true;
}

export async function runSecurityMaintenance(options: { send?: Send; now?: Date; appUrl?: string } = {}): Promise<{
	reminded: number;
	purged: number;
}> {
	const now = options.now ?? new Date();
	const appUrl = (options.appUrl ?? getEnv("APP_URL", DEFAULT_APP_URL)).replace(/\/+$/, "");
	const due = options.send ? await keysDueForReminder(now) : [];
	const send = options.send;
	const sent = send
		? await due.reduce<Promise<number>>(
				async (total, key) => (await total) + ((await remind(key, send, appUrl).catch(() => false)) ? 1 : 0),
				Promise.resolve(0),
			)
		: 0;
	const purged = await purgeSecurityEvents(undefined, now);
	return { reminded: sent, purged };
}
