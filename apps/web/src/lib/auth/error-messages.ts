import { getLocale, tl } from "@workspace/i18n";

/** What better-auth's client (and our own auth hooks) hand back on a refusal. */
export interface AuthErrorLike {
	code?: string;
	message?: string;
	status?: number;
}

const TOO_MANY_REQUESTS = 429;

const AUTH_MESSAGES: Record<string, () => string> = {
	INVALID_EMAIL_OR_PASSWORD: () => tl("E-mail ou mot de passe incorrect.", "Invalid email or password."),
	INVALID_PASSWORD: () => tl("Mot de passe incorrect.", "Incorrect password."),
	INVALID_EMAIL: () => tl("Adresse e-mail invalide.", "Invalid email address."),
	USER_ALREADY_EXISTS: () =>
		tl(
			"Un compte existe déjà avec cette adresse. Connectez-vous.",
			"An account already exists for this email. Sign in.",
		),
	USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: () =>
		tl(
			"Un compte existe déjà avec cette adresse. Connectez-vous ou utilisez une autre adresse.",
			"An account already exists for this email. Sign in or use another email.",
		),
	PASSWORD_TOO_SHORT: () => tl("Mot de passe trop court.", "Password too short."),
	PASSWORD_TOO_LONG: () => tl("Mot de passe trop long.", "Password too long."),
	INVALID_TOKEN: () =>
		tl("Ce lien n’est plus valide. Demandez-en un nouveau.", "This link is no longer valid. Request a new one."),
	TOKEN_EXPIRED: () => tl("Ce lien a expiré. Demandez-en un nouveau.", "This link has expired. Request a new one."),
	EMAIL_NOT_VERIFIED: () => tl("Vérifiez d’abord votre adresse e-mail.", "Verify your email address first."),
	EMAIL_ALREADY_VERIFIED: () =>
		tl("Cette adresse e-mail est déjà vérifiée.", "This email address is already verified."),
	USER_NOT_FOUND: () => tl("Aucun compte ne correspond.", "No matching account."),
	CREDENTIAL_ACCOUNT_NOT_FOUND: () =>
		tl(
			"Ce compte n’a pas de mot de passe : il se connecte avec Google.",
			"This account has no password: it signs in with Google.",
		),
	SESSION_EXPIRED: () =>
		tl("Votre session a expiré. Reconnectez-vous pour continuer.", "Your session expired. Sign in again to continue."),
	SESSION_NOT_FRESH: () => tl("Reconnectez-vous pour confirmer cette action.", "Sign in again to confirm this action."),
	SIGNUP_INVITE_ONLY: () =>
		tl("Les inscriptions se font sur invitation pour le moment.", "Sign-ups are invite-only right now."),
	DISPOSABLE_EMAIL: () =>
		tl(
			"Les adresses e-mail jetables ne sont pas acceptées. Utilisez votre adresse professionnelle ou personnelle.",
			"Disposable email addresses are not supported. Please use your work or personal email.",
		),
	INVITATION_NOT_FOUND: () =>
		tl("Cette invitation est introuvable ou a expiré.", "This invitation was not found or has expired."),
	YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: () =>
		tl(
			"Cette invitation est destinée à une autre adresse e-mail.",
			"This invitation was sent to another email address.",
		),
	EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION: () =>
		tl(
			"Vérifiez votre adresse e-mail avant de répondre à l’invitation.",
			"Verify your email address before answering the invitation.",
		),
	USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: () =>
		tl("Cette personne est déjà membre de l’organisation.", "This person is already a member of the organization."),
	USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: () =>
		tl("Cette personne a déjà une invitation en attente.", "This person already has a pending invitation."),
	YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: () =>
		tl("Seuls les administrateurs peuvent inviter.", "Only admins can invite."),
	YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE: () =>
		tl("Vous ne pouvez pas inviter avec ce rôle.", "You can’t invite someone with this role."),
	YOU_ARE_NOT_ALLOWED_TO_CANCEL_THIS_INVITATION: () =>
		tl("Vous ne pouvez pas annuler cette invitation.", "You can’t cancel this invitation."),
	INVITATION_LIMIT_REACHED: () => tl("Limite d’invitations atteinte.", "Invitation limit reached."),
	ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: () =>
		tl("L’organisation a atteint son nombre maximal de membres.", "The organization has reached its member limit."),
	YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER: () =>
		tl(
			"Vous êtes le seul propriétaire : nommez-en un autre avant de partir.",
			"You’re the only owner: name another before leaving.",
		),
	INVALID_CODE: () => tl("Code incorrect.", "Incorrect code."),
	INVALID_BACKUP_CODE: () => tl("Code de secours incorrect.", "Incorrect backup code."),
	TOO_MANY_ATTEMPTS: () => tl("Trop de tentatives.", "Too many attempts."),
	TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: () =>
		tl("Trop de tentatives. Demandez un nouveau code.", "Too many attempts. Request a new code."),
	UNABLE_TO_CREATE_CUSTOMER: () =>
		tl(
			"Impossible de préparer le paiement chez Stripe. Réessayez dans un instant.",
			"Stripe could not prepare the payment. Try again in a moment.",
		),
	EMAIL_VERIFICATION_REQUIRED: () =>
		tl("Vérifiez votre adresse e-mail avant de vous abonner.", "Verify your email address before subscribing."),
	ALREADY_SUBSCRIBED_PLAN: () => tl("Vous êtes déjà abonné à cette offre.", "You’re already subscribed to this plan."),
	SUBSCRIPTION_NOT_FOUND: () => tl("Aucun abonnement trouvé.", "No subscription found."),
	SUBSCRIPTION_PLAN_NOT_FOUND: () => tl("Cette offre est introuvable.", "This plan was not found."),
	UNABLE_TO_CREATE_BILLING_PORTAL: () =>
		tl(
			"Impossible d’ouvrir l’espace de facturation Stripe. Réessayez dans un instant.",
			"Could not open the Stripe billing portal. Try again in a moment.",
		),
};

/**
 * better-auth answers in English. A known code gets our wording in the visitor's
 * language; an unknown one shows the fallback in French, and the server's own
 * message in English, so a French reader never sees an untranslated sentence.
 */
export function authErrorMessage(error: AuthErrorLike | null | undefined, fallback: string): string {
	if (!error) return fallback;
	const known = error.code ? AUTH_MESSAGES[error.code] : undefined;
	if (known) return known();
	if (error.status === TOO_MANY_REQUESTS) {
		return tl(
			"Trop de tentatives. Patientez un instant, puis réessayez.",
			"Too many attempts. Wait a moment, then try again.",
		);
	}
	return getLocale() === "en" && error.message ? error.message : fallback;
}

/** better-auth's server API throws an APIError whose body carries the code. */
export function authErrorOfThrown(error: unknown): AuthErrorLike | null {
	if (!(error instanceof Error)) return null;
	const { body, statusCode } = error as { body?: { code?: unknown }; statusCode?: unknown };
	if (typeof body?.code !== "string") return null;
	return { code: body.code, message: error.message, status: typeof statusCode === "number" ? statusCode : undefined };
}

/** For server functions: re-throws a better-auth refusal in the request's language; anything else as it came. */
export async function withTranslatedAuthErrors<T>(run: () => Promise<T>, fallback: () => string): Promise<T> {
	try {
		return await run();
	} catch (error) {
		const refusal = authErrorOfThrown(error);
		if (refusal) throw new Error(authErrorMessage(refusal, fallback()));
		throw error;
	}
}
