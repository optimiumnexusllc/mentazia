/** The signed link a report recipient follows to stop receiving one brand's reports. */

import { signEmailToken, verifyEmailToken } from "../digest/token";

const SEPARATOR = "|";

export function signReportUnsubscribe(brandId: string, email: string, key?: string): string {
	const subject = `${brandId}${SEPARATOR}${email.trim().toLowerCase()}`;
	return key === undefined
		? signEmailToken("unsubscribe-client-report", subject)
		: signEmailToken("unsubscribe-client-report", subject, key);
}

export function verifyReportUnsubscribe(token: string, key?: string): { brandId: string; email: string } | null {
	const subject =
		key === undefined
			? verifyEmailToken("unsubscribe-client-report", token)
			: verifyEmailToken("unsubscribe-client-report", token, key);
	if (!subject) return null;
	const at = subject.indexOf(SEPARATOR);
	if (at <= 0 || at === subject.length - 1) return null;
	return { brandId: subject.slice(0, at), email: subject.slice(at + 1) };
}
