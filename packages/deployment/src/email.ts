/** The Resend client is built lazily, so importing this with dummy env (the mode smoke test) needs no key. */
import { Resend } from "resend";
import type { EmailContent } from "./email-templates";

let client: Resend | null = null;

function getResendClient(): Resend {
	if (!client) client = new Resend(process.env.RESEND_API_KEY);
	return client;
}

/** "Name <address>" with the configured address, so an agency can sign its reports without its own domain. */
export function senderWithName(from: string, name: string | undefined): string {
	const cleaned = name?.replace(/["<>\r\n\\]/g, "").trim();
	if (!cleaned) return from;
	const address = /<([^>]+)>/.exec(from)?.[1] ?? from.trim();
	return `"${cleaned}" <${address}>`;
}

export async function sendEmail(to: string, content: EmailContent): Promise<void> {
	const configured = process.env.RESEND_FROM_EMAIL;
	if (!configured) throw new Error("RESEND_FROM_EMAIL is not set");
	const { fromName, ...message } = content;
	const { error } = await getResendClient().emails.send({ from: senderWithName(configured, fromName), to, ...message });
	if (error) throw new Error(`Resend send failed: ${error.message}`);
}
