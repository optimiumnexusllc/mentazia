/**
 * Who may change the payment configuration, and with what proof. Every action needs an instance
 * administrator; a live-mode action also needs the word LIVE typed, a session opened less than ten minutes
 * ago and the account's password. An administrator who signs in only with Google has no password to give:
 * for them the recent sign-in is the re-authentication.
 */

import type { StripeMode } from "@workspace/lib/billing/config-store";

export const LIVE_CONFIRMATION = "LIVE";

const MINUTE_MS = 60_000;
const FRESH_SESSION_MINUTES = 10;
export const FRESH_SESSION_MS = FRESH_SESSION_MINUTES * MINUTE_MS;

export type PasswordCheck = "ok" | "wrong" | "absent" | "no-credential";

export type GuardRefusal = "not-admin" | "confirmation" | "stale-session" | "password-required" | "password-wrong";

export interface GuardInput {
	isAdmin: boolean;
	mode: StripeMode;
	confirmation: string | undefined;
	sessionCreatedAt: Date;
	now: Date;
	password: PasswordCheck;
}

export type GuardDecision = { ok: true } | { ok: false; refusal: GuardRefusal };

const PASSWORD_REFUSALS: Record<PasswordCheck, GuardRefusal | null> = {
	ok: null,
	"no-credential": null,
	absent: "password-required",
	wrong: "password-wrong",
};

export function guardBillingAction(input: GuardInput): GuardDecision {
	if (!input.isAdmin) return { ok: false, refusal: "not-admin" };
	if (input.mode === "test") return { ok: true };
	if (input.confirmation?.trim() !== LIVE_CONFIRMATION) return { ok: false, refusal: "confirmation" };
	if (input.now.getTime() - input.sessionCreatedAt.getTime() >= FRESH_SESSION_MS) {
		return { ok: false, refusal: "stale-session" };
	}
	const refusal = PASSWORD_REFUSALS[input.password];
	return refusal ? { ok: false, refusal } : { ok: true };
}

export const GUARD_MESSAGES: Record<GuardRefusal, { fr: string; en: string }> = {
	"not-admin": { fr: "Réservé aux administrateurs de l’instance.", en: "Instance administrators only." },
	confirmation: {
		fr: "Mode live : tapez LIVE pour confirmer.",
		en: "Live mode: type LIVE to confirm.",
	},
	"stale-session": {
		fr: "Mode live : reconnectez-vous (session de moins de 10 minutes requise), puis recommencez.",
		en: "Live mode: sign in again (a session under 10 minutes old is required), then retry.",
	},
	"password-required": {
		fr: "Mode live : confirmez votre mot de passe.",
		en: "Live mode: confirm your password.",
	},
	"password-wrong": { fr: "Mot de passe incorrect.", en: "Incorrect password." },
};
