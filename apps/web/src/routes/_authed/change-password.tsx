import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouteContext } from "@tanstack/react-router";
import type { ClientConfig } from "@workspace/config/types";
import { authClient } from "@workspace/lib/auth/client";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { useState } from "react";
import FullPageCard from "@/components/full-page-card";
import { authErrorMessage } from "@/lib/auth/error-messages";
import { buildTitle, getAppName } from "@/lib/route-head";

export const Route = createFileRoute("/_authed/change-password")({
	head: ({ match }) => {
		const appName = getAppName(match);
		return {
			meta: [
				{ title: buildTitle("Changer le mot de passe", { appName }) },
				{ name: "description", content: "Changez le mot de passe de votre compte." },
			],
		};
	},
	component: ChangePasswordPage,
});

function ChangePasswordPage() {
	const { clientConfig } = useRouteContext({ strict: false }) as { clientConfig?: ClientConfig };

	if (clientConfig?.mode === "demo" || clientConfig?.mode === "whitelabel") {
		return (
			<FullPageCard
				title="Changer le mot de passe"
				subtitle={
					clientConfig.mode === "demo"
						? "Le changement de mot de passe est désactivé dans la démo."
						: "Changez votre mot de passe auprès de votre fournisseur d’identité."
				}
				showBackButton
			/>
		);
	}

	return <PasswordAccountGate />;
}

function PasswordAccountGate() {
	const accounts = useQuery({
		queryKey: ["auth", "accounts"],
		queryFn: async () => {
			const result = await authClient.listAccounts();
			if (result.error) throw new Error(result.error.message);
			return result.data;
		},
	});

	if (accounts.isPending) return null;

	if (accounts.data && !accounts.data.some((account) => account.providerId === "credential")) {
		return (
			<FullPageCard title="Changer le mot de passe" subtitle="Vous n’avez pas encore de mot de passe." showBackButton>
				<Link to="/auth/forgot-password" className={buttonVariants({ className: "w-full" })}>
					Définir un mot de passe
				</Link>
			</FullPageCard>
		);
	}

	return <ChangePasswordForm />;
}

function ChangePasswordForm() {
	const [currentPassword, setCurrentPassword] = useState("");
	const [newPassword, setNewPassword] = useState("");
	const [confirmPassword, setConfirmPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [updated, setUpdated] = useState(false);

	async function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		if (newPassword !== confirmPassword) {
			setError("Les mots de passe ne correspondent pas");
			return;
		}
		setLoading(true);

		try {
			const result = await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
			if (result.error) {
				setError(authErrorMessage(result.error, "Impossible de changer le mot de passe"));
				setLoading(false);
				return;
			}
			setUpdated(true);
		} catch {
			setError("Une erreur est survenue. Veuillez réessayer.");
			setLoading(false);
		}
	}

	if (updated) {
		return (
			<FullPageCard title="Mot de passe mis à jour" subtitle="Votre mot de passe a été modifié.">
				<Link to="/app" className={buttonVariants({ className: "w-full" })}>
					Continuer
				</Link>
			</FullPageCard>
		);
	}

	return (
		<FullPageCard
			title="Changer le mot de passe"
			subtitle="Saisissez votre mot de passe actuel et choisissez-en un nouveau."
		>
			<form onSubmit={handleSubmit} className="space-y-4 w-full">
				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}
				<div className="space-y-2">
					<Label htmlFor="current-password">Mot de passe actuel</Label>
					<Input
						id="current-password"
						type="password"
						placeholder="Mot de passe actuel"
						value={currentPassword}
						onChange={(e) => setCurrentPassword(e.target.value)}
						required
						autoComplete="current-password"
						autoFocus
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="new-password">Nouveau mot de passe</Label>
					<Input
						id="new-password"
						type="password"
						placeholder="Nouveau mot de passe"
						value={newPassword}
						onChange={(e) => setNewPassword(e.target.value)}
						required
						autoComplete="new-password"
						minLength={8}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="confirm-password">Confirmer le nouveau mot de passe</Label>
					<Input
						id="confirm-password"
						type="password"
						placeholder="Confirmer le nouveau mot de passe"
						value={confirmPassword}
						onChange={(e) => setConfirmPassword(e.target.value)}
						required
						autoComplete="new-password"
						minLength={8}
					/>
				</div>
				<Button type="submit" className="w-full" disabled={loading}>
					{loading ? "Modification…" : "Changer le mot de passe"}
				</Button>
			</form>
		</FullPageCard>
	);
}
