/**
 * /auth/security - the account's second factor. Everyone may turn it on; an instance
 * admin must, and confirms it for a session that signed in another way before
 * the admin console opens.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { authClient } from "@workspace/lib/auth/client";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useState } from "react";
import { CopyField } from "@/components/copy-button";
import { TotpQr } from "@/components/security/totp-qr";
import { TwoFactorCodeForm } from "@/components/security/two-factor-code-form";
import { authErrorMessage } from "@/lib/auth/error-messages";
import { pageHead } from "@/lib/route-head";
import { viewerQuery } from "@/lib/viewer/queries";
import { type AccountSecurity, getAccountSecurityFn } from "@/server/security-fn";

export const Route = createFileRoute("/auth/security")({
	validateSearch: (search: Record<string, unknown>): { admin?: boolean } => ({
		admin: search.admin === true || search.admin === "true" ? true : undefined,
	}),
	// Outside the app shell, so an admin held back from the console still reaches it.
	beforeLoad: async ({ context, location }) => {
		const viewer = await context.queryClient.ensureQueryData({ ...viewerQuery, revalidateIfStale: true });
		if (!viewer) throw redirect({ to: "/auth/login", search: { returnTo: location.href } });
	},
	head: pageHead({
		title: "Sécurité du compte",
		description: "Activez la vérification en deux étapes de votre compte.",
	}),
	component: SecurityPage,
});

const securityQueryKey = ["account-security"] as const;

function useRefresh() {
	const queryClient = useQueryClient();
	const router = useRouter();
	return async () => {
		await queryClient.invalidateQueries({ queryKey: securityQueryKey });
		await queryClient.invalidateQueries({ queryKey: viewerQuery.queryKey });
		await router.invalidate();
	};
}

function SecurityPage() {
	const { data, isPending, error } = useQuery({ queryKey: securityQueryKey, queryFn: () => getAccountSecurityFn() });

	return (
		<div className="mx-auto max-w-3xl space-y-8 p-6">
			<header className="space-y-1">
				<h1 className="text-3xl font-bold">{tl("Sécurité du compte", "Account Security")}</h1>
				<p className="text-muted-foreground">
					{tl(
						"La vérification en deux étapes demande un code de votre téléphone en plus du mot de passe, lors d’une connexion par e-mail. Une connexion par Google n’en demande pas : votre compte Google la protège. Le code reste exigé pour modifier ce réglage et, pour les administrateurs de l’instance, pour ouvrir la console d’administration.",
						"Two-step verification asks for a code from your phone on top of your password when you sign in with your email. Signing in with Google does not ask for one: your Google account protects it. The code is still required to change this setting and, for instance admins, to open the admin console.",
					)}
				</p>
			</header>
			{isPending ? <Skeleton className="h-64 w-full" /> : null}
			{error ? <p className="text-sm text-destructive">{error.message}</p> : null}
			{data ? <SecurityContent security={data} /> : null}
		</div>
	);
}

function SecurityContent({ security }: { security: AccountSecurity }) {
	return (
		<>
			<AdminNotice security={security} />
			<Card>
				<CardHeader>
					<CardTitle className="flex items-center gap-2">
						{tl("Vérification en deux étapes", "Two-Step Verification")}
						{security.twoFactorEnabled ? (
							<Badge variant="secondary">{tl("Activée", "On")}</Badge>
						) : (
							<Badge variant="outline">{tl("Désactivée", "Off")}</Badge>
						)}
					</CardTitle>
					<CardDescription>
						{tl(
							"Fonctionne avec Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden ou toute application TOTP.",
							"Works with Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden or any TOTP app.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-6">
					{security.twoFactorEnabled ? (
						<ManageTwoFactor security={security} />
					) : (
						<EnableTwoFactor hasPassword={security.hasPassword} />
					)}
				</CardContent>
			</Card>
		</>
	);
}

function AdminNotice({ security }: { security: AccountSecurity }) {
	const refresh = useRefresh();
	if (!security.isAdmin || security.adminState === "ok" || security.adminState === "not-admin") return null;
	if (security.adminState === "enroll") {
		return (
			<Alert>
				<AlertTitle>{tl("Requis pour la console d’administration", "Required for the Admin Console")}</AlertTitle>
				<AlertDescription>
					{tl(
						"Votre compte administre toute l’instance : activez la vérification en deux étapes ci-dessous pour ouvrir la console et emprunter l’identité d’un utilisateur.",
						"Your account administers the whole instance: turn on two-step verification below to open the console and impersonate users.",
					)}
				</AlertDescription>
			</Alert>
		);
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Confirmez cette session", "Confirm This Session")}</CardTitle>
				<CardDescription>
					{tl(
						"Cette session a été ouverte sans second facteur (par exemple avec Google). Saisissez un code pour ouvrir la console d’administration.",
						"This session was opened without a second factor (with Google, for instance). Enter a code to open the admin console.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<TwoFactorCodeForm
					submitLabel={tl("Confirmer", "Confirm")}
					onVerified={async () => {
						await refresh();
						window.location.href = "/admin";
					}}
				/>
			</CardContent>
		</Card>
	);
}

function PasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
	return (
		<div className="space-y-2">
			<Label htmlFor="security-password">{tl("Mot de passe actuel", "Current Password")}</Label>
			<Input
				id="security-password"
				type="password"
				autoComplete="current-password"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				required
			/>
		</div>
	);
}

function BackupCodes({ codes }: { codes: string[] }) {
	return (
		<div className="space-y-2">
			<p className="text-sm font-medium">{tl("Codes de secours", "Backup Codes")}</p>
			<p className="text-sm text-muted-foreground">
				{tl(
					"Chaque code sert une fois si vous perdez votre téléphone. Conservez-les dans un gestionnaire de mots de passe : ils ne seront plus affichés.",
					"Each code works once if you lose your phone. Keep them in a password manager: they won’t be shown again.",
				)}
			</p>
			<ul className="grid grid-cols-2 gap-2 rounded-md border bg-muted/40 p-3 font-mono text-sm sm:grid-cols-3">
				{codes.map((code) => (
					<li key={code}>{code}</li>
				))}
			</ul>
			<CopyField value={codes.join(" ")} label={tl("Tous les codes de secours", "All Backup Codes")} />
		</div>
	);
}

interface Enrollment {
	totpURI: string;
	backupCodes: string[];
}

function secretOf(uri: string): string {
	try {
		return new URL(uri).searchParams.get("secret") ?? "";
	} catch {
		return "";
	}
}

function EnableTwoFactor({ hasPassword }: { hasPassword: boolean }) {
	const refresh = useRefresh();
	const [password, setPassword] = useState("");
	const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);

	async function start(event: React.FormEvent) {
		event.preventDefault();
		setError(null);
		setLoading(true);
		const result = await authClient.twoFactor.enable(hasPassword ? { password } : {});
		setLoading(false);
		const data = result.data as Partial<Enrollment> | null;
		if (result.error || !data?.totpURI || !data.backupCodes) {
			setError(
				authErrorMessage(result.error, tl("Impossible de commencer l’activation.", "Couldn’t start the setup.")),
			);
			return;
		}
		setEnrollment({ totpURI: data.totpURI, backupCodes: data.backupCodes });
	}

	if (enrollment) {
		return (
			<div className="space-y-6">
				<div className="flex flex-col gap-4 sm:flex-row sm:items-start">
					<TotpQr uri={enrollment.totpURI} label={tl("QR code à scanner", "QR Code to Scan")} />
					<div className="min-w-0 flex-1 space-y-2 text-sm">
						<p>
							{tl(
								"1. Scannez ce QR code avec votre application d’authentification, ou saisissez la clé ci-dessous.",
								"1. Scan this QR code with your authenticator app, or enter the key below.",
							)}
						</p>
						<CopyField value={secretOf(enrollment.totpURI)} label={tl("Clé de configuration", "Setup Key")} />
						<p>{tl("2. Saisissez le code qu’elle affiche.", "2. Enter the code it shows.")}</p>
					</div>
				</div>
				<BackupCodes codes={enrollment.backupCodes} />
				<TwoFactorCodeForm submitLabel={tl("Activer", "Turn On")} onVerified={refresh} />
			</div>
		);
	}

	return (
		<form onSubmit={start} className="space-y-4">
			{error ? (
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			) : null}
			{hasPassword ? <PasswordField value={password} onChange={setPassword} /> : null}
			<Button type="submit" disabled={loading}>
				{loading
					? tl("Préparation…", "Preparing…")
					: tl("Activer la vérification en deux étapes", "Turn On Two-Step Verification")}
			</Button>
		</form>
	);
}

function ConfirmBeforeManaging({ security }: { security: AccountSecurity }) {
	const refresh = useRefresh();
	// The admin notice above already asks for the code.
	const askedAbove = security.isAdmin && security.adminState === "verify";
	return (
		<div className="space-y-4">
			<p className="text-sm text-muted-foreground">
				{askedAbove
					? tl(
							"Confirmez d’abord cette session avec un code, ci-dessus, pour gérer la vérification en deux étapes.",
							"First confirm this session with a code, above, to manage two-step verification.",
						)
					: tl(
							"Cette session a été ouverte sans second facteur. Saisissez un code de votre application ou un code de secours pour gérer la vérification en deux étapes.",
							"This session was opened without a second factor. Enter a code from your app or a backup code to manage two-step verification.",
						)}
			</p>
			{askedAbove ? null : <TwoFactorCodeForm submitLabel={tl("Confirmer", "Confirm")} onVerified={refresh} />}
		</div>
	);
}

function ManageTwoFactor({ security }: { security: AccountSecurity }) {
	if (!security.sessionConfirmed) return <ConfirmBeforeManaging security={security} />;
	return <ManageConfirmedTwoFactor security={security} />;
}

function ManageConfirmedTwoFactor({ security }: { security: AccountSecurity }) {
	const refresh = useRefresh();
	const [password, setPassword] = useState("");
	const [codes, setCodes] = useState<string[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const passwordBody = security.hasPassword ? { password } : {};
	const mayDisable = !(security.isAdmin && security.adminTwoFactorRequired);

	async function regenerate() {
		setError(null);
		setLoading(true);
		const result = await authClient.twoFactor.generateBackupCodes(passwordBody as { password: string });
		setLoading(false);
		if (result.error || !result.data) {
			setError(authErrorMessage(result.error, tl("Impossible de générer les codes.", "Couldn’t generate the codes.")));
			return;
		}
		setCodes(result.data.backupCodes);
	}

	async function disable() {
		setError(null);
		setLoading(true);
		const result = await authClient.twoFactor.disable(passwordBody as { password: string });
		setLoading(false);
		if (result.error) {
			setError(authErrorMessage(result.error, tl("Impossible de désactiver.", "Couldn’t turn it off.")));
			return;
		}
		await refresh();
	}

	return (
		<div className="space-y-4">
			{error ? (
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			) : null}
			{security.hasPassword ? <PasswordField value={password} onChange={setPassword} /> : null}
			<div className="flex flex-wrap gap-2">
				<Button type="button" variant="outline" disabled={loading} onClick={regenerate}>
					{tl("Générer de nouveaux codes de secours", "Generate New Backup Codes")}
				</Button>
				{mayDisable ? (
					<Button type="button" variant="destructive" disabled={loading} onClick={disable}>
						{tl("Désactiver", "Turn Off")}
					</Button>
				) : null}
			</div>
			{mayDisable ? null : (
				<p className="text-sm text-muted-foreground">
					{tl(
						"Obligatoire pour les administrateurs de l’instance. Téléphone perdu sans codes de secours : demandez à l’opérateur de la réinitialiser.",
						"Required for instance admins. Lost your phone and backup codes? Ask the operator to reset it.",
					)}
				</p>
			)}
			{codes ? <BackupCodes codes={codes} /> : null}
		</div>
	);
}
