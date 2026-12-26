/**
 * /auth/register - Account registration page
 *
 * Available in local mode for the single bootstrap signup and in cloud mode
 * for public self-serve signup. Cloud requires email verification before
 * sign-in and also offers Google OAuth.
 */

import { IconBrandGoogle } from "@tabler/icons-react";
import { createFileRoute, Link, useNavigate, useRouteContext } from "@tanstack/react-router";
import { CLOUD_ENTRY_PRICE_USD } from "@workspace/config/plans";
import type { ClientConfig } from "@workspace/config/types";
import { tl } from "@workspace/i18n";
import { authClient } from "@workspace/lib/auth/client";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Separator } from "@workspace/ui/components/separator";
import { useState } from "react";
import { AuthSplitLayout } from "@/components/auth/auth-split-layout";
import { SalesFooterLinks, SalesPanel } from "@/components/auth/sales-panel";
import FullPageCard from "@/components/full-page-card";
import { LegalConsentNotice } from "@/components/legal-consent-notice";
import { CAPTCHA_FAILED_MESSAGE, CaptchaError, isCaptchaRejection, useTurnstile } from "@/hooks/use-turnstile";
import { type AttributionParams, attributionParams } from "@/lib/attribution";
import { authErrorMessage } from "@/lib/auth/error-messages";
import { safeReturnTo } from "@/lib/return-to";
import { buildTitle, getAppName } from "@/lib/route-head";

export const Route = createFileRoute("/auth/register")({
	validateSearch: (search: Record<string, unknown>): { returnTo?: string } & AttributionParams => ({
		...(typeof search.returnTo === "string" ? { returnTo: search.returnTo } : {}),
		...attributionParams(search),
	}),
	head: ({ match }) => {
		const appName = getAppName(match);
		return {
			meta: [{ title: buildTitle("Inscription", { appName }) }, { name: "description", content: "Créez un compte." }],
		};
	},
	component: RegisterPage,
});

function RegisterPage() {
	const search = Route.useSearch();
	const { returnTo } = search;
	const context = useRouteContext({ strict: false }) as { clientConfig?: ClientConfig };
	const canRegister = context.clientConfig?.canRegister ?? false;

	if (!canRegister) {
		window.location.href = "/auth/login";
		return null;
	}

	return (
		<RegisterForm
			returnTo={returnTo}
			attribution={attributionParams(search)}
			isCloud={context.clientConfig?.mode === "cloud"}
			hasUsers={context.clientConfig?.hasUsers ?? false}
		/>
	);
}

export function RegisterForm({
	returnTo,
	attribution,
	isCloud,
	hasUsers,
}: {
	returnTo?: string;
	attribution?: AttributionParams;
	isCloud?: boolean;
	/** A local instance before its bootstrap signup has nowhere to send an existing account. */
	hasUsers?: boolean;
}) {
	const navigate = useNavigate();
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [pendingVerification, setPendingVerification] = useState(false);
	const turnstile = useTurnstile();
	const source = isCloud ? "cloud-signup" : "self-hosted-signup";

	async function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		setLoading(true);

		try {
			const result = await authClient.signUp.email({
				email,
				password,
				name,
				...(isCloud && { callbackURL: safeReturnTo(returnTo) }),
				fetchOptions: { headers: await turnstile.getCaptchaHeaders() },
			});

			if (result.error) {
				setError(
					isCaptchaRejection(result.error)
						? CAPTCHA_FAILED_MESSAGE
						: authErrorMessage(result.error, "L’inscription a échoué"),
				);
				setLoading(false);
				return;
			}

			if (isCloud) {
				setPendingVerification(true);
				setLoading(false);
				return;
			}

			navigate({ to: returnTo ?? "/app" });
		} catch (err) {
			setError(err instanceof CaptchaError ? err.message : "Une erreur est survenue. Veuillez réessayer.");
			setLoading(false);
		}
	}

	if (pendingVerification) {
		return <CheckYourEmail email={email} returnTo={returnTo} />;
	}

	return (
		<AuthSplitLayout
			title={isCloud ? "Commencez à suivre votre visibilité IA" : "Créez votre compte administrateur"}
			subtitle={
				isCloud
					? tl(
							`Offres à partir de ${CLOUD_ENTRY_PRICE_USD} $/mois. Sans engagement.`,
							`Plans from $${CLOUD_ENTRY_PRICE_USD}/month. No commitment.`,
						)
					: "C’est le compte propriétaire de votre plateforme."
			}
			pitch={<SalesPanel variant={isCloud ? "cloud" : "self-hosted"} source={source} />}
			footer={<SalesFooterLinks source={source} />}
		>
			{isCloud && (
				<div className="space-y-4 w-full pb-4">
					<Button
						type="button"
						variant="outline"
						className="w-full"
						onClick={() => authClient.signIn.social({ provider: "google", callbackURL: safeReturnTo(returnTo) })}
					>
						<IconBrandGoogle className="size-4" />
						Continuer avec Google
					</Button>
					<LegalConsentNotice action="continuant avec Google," />
					<div className="flex items-center gap-3">
						<Separator className="flex-1" />
						<span className="text-xs text-muted-foreground">ou</span>
						<Separator className="flex-1" />
					</div>
				</div>
			)}
			<form onSubmit={handleSubmit} className="space-y-4 w-full">
				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}
				<div className="space-y-2">
					<Label htmlFor="name">Nom</Label>
					<Input
						id="name"
						type="text"
						placeholder="Votre nom"
						value={name}
						onChange={(e) => setName(e.target.value)}
						required
						autoComplete="name"
						autoFocus
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="email">E-mail</Label>
					<Input
						id="email"
						type="email"
						placeholder="vous@exemple.com"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						required
						autoComplete="email"
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="password">Mot de passe</Label>
					<Input
						id="password"
						type="password"
						placeholder="Créez un mot de passe"
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						required
						autoComplete="new-password"
						minLength={isCloud ? 8 : 6}
					/>
				</div>
				{turnstile.widget}
				<Button type="submit" className="w-full" disabled={loading}>
					{loading ? "Création du compte…" : "Créer mon compte"}
				</Button>
				<LegalConsentNotice action="créant un compte," />
			</form>
			{hasUsers && (
				<p className="text-sm text-muted-foreground pt-4">
					Déjà un compte ?{" "}
					<Link
						to="/auth/login"
						search={{ ...(returnTo ? { returnTo } : {}), ...attribution }}
						className="text-primary hover:underline font-medium"
					>
						Se connecter
					</Link>
				</p>
			)}
		</AuthSplitLayout>
	);
}

function CheckYourEmail({ email, returnTo }: { email: string; returnTo?: string }) {
	const [resending, setResending] = useState(false);
	const [resendError, setResendError] = useState<string | null>(null);
	const [resent, setResent] = useState(false);
	const turnstile = useTurnstile();

	async function handleResend() {
		setResending(true);
		setResendError(null);
		setResent(false);
		try {
			const result = await authClient.sendVerificationEmail({
				email,
				callbackURL: safeReturnTo(returnTo),
				fetchOptions: { headers: await turnstile.getCaptchaHeaders() },
			});
			if (isCaptchaRejection(result.error)) setResendError(CAPTCHA_FAILED_MESSAGE);
			else if (result.error)
				setResendError(authErrorMessage(result.error, "Impossible de renvoyer l’e-mail. Veuillez réessayer."));
			else setResent(true);
		} catch (err) {
			setResendError(err instanceof CaptchaError ? err.message : "Une erreur est survenue. Veuillez réessayer.");
		} finally {
			setResending(false);
		}
	}

	// The email leaves in the background: the page cannot know it arrived, only that it was asked for.
	return (
		<FullPageCard
			title="Vérifiez vos e-mails"
			subtitle={tl(
				`Un lien de vérification part vers ${email}.`,
				`A verification link is on its way to ${email}.`,
			)}
		>
			<div className="space-y-4 w-full">
				<p className="text-sm text-muted-foreground text-center">
					{tl(
						"Cliquez sur le lien reçu pour vérifier votre adresse et commencer. Le lien expire, ne tardez pas. Rien reçu après 5 minutes ? Vérifiez l’adresse et vos indésirables, puis renvoyez l’e-mail.",
						"Click the link you receive to verify your address and get started. The link expires, so don’t wait. Nothing after 5 minutes? Check the address and your spam folder, then send the email again.",
					)}
				</p>
				{resendError && (
					<Alert variant="destructive">
						<AlertDescription>{resendError}</AlertDescription>
					</Alert>
				)}
				{resent && <ResentNotice email={email} />}
				{turnstile.widget}
				<Button type="button" variant="outline" className="w-full" onClick={handleResend} disabled={resending}>
					{resending ? "Envoi…" : "Renvoyer l’e-mail de vérification"}
				</Button>
			</div>
		</FullPageCard>
	);
}

export function ResentNotice({ email }: { email: string }) {
	return (
		<p role="status" className="text-sm text-center text-emerald-700">
			{tl(
				`E-mail renvoyé à ${email}. Pensez à regarder dans vos indésirables.`,
				`Email sent again to ${email}. Check your spam folder too.`,
			)}
		</p>
	);
}
