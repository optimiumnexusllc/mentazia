import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it } from "vitest";
import { authErrorMessage, authErrorOfThrown, withTranslatedAuthErrors } from "../error-messages";

/** The codes and English messages better-auth (and our cloud hooks) answer with. */
const REFUSALS: Record<string, string> = {
	INVALID_EMAIL_OR_PASSWORD: "Invalid email or password",
	USER_ALREADY_EXISTS: "User already exists.",
	USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "User already exists. Use another email.",
	PASSWORD_TOO_SHORT: "Password too short",
	INVALID_TOKEN: "Invalid token",
	TOKEN_EXPIRED: "Token expired",
	INVALID_PASSWORD: "Invalid password",
	SIGNUP_INVITE_ONLY: "Sign-ups are invite-only right now.",
	DISPOSABLE_EMAIL: "Disposable email addresses are not supported. Please use your work or personal email.",
	INVITATION_NOT_FOUND: "Invitation not found",
	YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: "You are not the recipient of the invitation",
	USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: "User is already a member of this organization",
	USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: "User is already invited to this organization",
	YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: "You are not allowed to invite users to this organization",
	// The Stripe plugin's, answered when "Subscribe" starts a checkout.
	UNABLE_TO_CREATE_CUSTOMER: "Unable to create customer",
	EMAIL_VERIFICATION_REQUIRED: "Email verification is required before you can subscribe to a plan",
	ALREADY_SUBSCRIBED_PLAN: "You're already subscribed to this plan",
	SUBSCRIPTION_NOT_FOUND: "Subscription not found",
	SUBSCRIPTION_PLAN_NOT_FOUND: "Subscription plan not found",
	UNABLE_TO_CREATE_BILLING_PORTAL: "Unable to create billing portal session",
};

describe("auth refusals shown to the visitor", () => {
	it.each(Object.entries(REFUSALS))("says %s in French to a French reader", (code, english) => {
		const shown = runWithLocale("fr", () => authErrorMessage({ code, message: english }, "Échec"));
		expect(shown).not.toBe(english);
		expect(shown).not.toBe("Échec");
		expect(shown).not.toMatch(/\b(the|is|not|already|invalid|user)\b/i);
	});

	it("says it in English to an English reader", () => {
		const shown = runWithLocale("en", () => authErrorMessage({ code: "SIGNUP_INVITE_ONLY", message: "x" }, "Failed"));
		expect(shown).toBe("Sign-ups are invite-only right now.");
	});

	it("falls back to French for an unknown code, and keeps the server's English for an English reader", () => {
		const error = { code: "SOMETHING_NEW", message: "Something new went wrong" };
		expect(runWithLocale("fr", () => authErrorMessage(error, "Une erreur est survenue."))).toBe(
			"Une erreur est survenue.",
		);
		expect(runWithLocale("en", () => authErrorMessage(error, "Failed"))).toBe("Something new went wrong");
	});

	it("explains a rate limit", () => {
		expect(runWithLocale("fr", () => authErrorMessage({ status: 429, message: "Too many requests" }, "x"))).toContain(
			"Trop de tentatives",
		);
	});

	it("translates a refusal thrown by better-auth's server API", async () => {
		const thrown = Object.assign(new Error("Invitation not found"), {
			statusCode: 400,
			body: { code: "INVITATION_NOT_FOUND", message: "Invitation not found" },
		});
		expect(authErrorOfThrown(thrown)?.code).toBe("INVITATION_NOT_FOUND");
		const refusal = await runWithLocale("fr", () =>
			withTranslatedAuthErrors(
				() => Promise.reject(thrown),
				() => "Échec",
			).catch((error: Error) => error.message),
		);
		expect(refusal).toBe("Cette invitation est introuvable ou a expiré.");
	});

	it("lets other errors through untouched", async () => {
		const other = new Error("database down");
		await expect(
			withTranslatedAuthErrors(
				() => Promise.reject(other),
				() => "Échec",
			),
		).rejects.toBe(other);
	});
});
