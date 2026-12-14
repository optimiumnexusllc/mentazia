/**
 * Asks for a code from the authenticator app, or one of the backup codes. Used
 * after a password sign-in, and by an admin confirming a session that signed in
 * another way.
 */
import { tl } from "@workspace/i18n";
import { authClient } from "@workspace/lib/auth/client";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { useState } from "react";

type Factor = "totp" | "backup";

const TOTP_DIGITS = 6;

function errorText(message: string | undefined): string {
	return message ?? tl("Code incorrect. Réessayez.", "Wrong code. Try again.");
}

export function TwoFactorCodeForm({
	onVerified,
	submitLabel,
}: {
	onVerified: () => void | Promise<void>;
	submitLabel?: string;
}) {
	const [factor, setFactor] = useState<Factor>("totp");
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);

	async function handleSubmit(event: React.FormEvent) {
		event.preventDefault();
		setError(null);
		setLoading(true);
		// Spaces a person types or pastes between digit groups: "123 456" becomes "123456"; "abc-def" is kept.
		// https://regex101.com/?regex=%5Cs%2B&flags=g
		const trimmed = code.replace(/\s+/g, "");
		const result =
			factor === "totp"
				? await authClient.twoFactor.verifyTotp({ code: trimmed })
				: await authClient.twoFactor.verifyBackupCode({ code: trimmed });
		if (result.error) {
			setError(errorText(result.error.message));
			setLoading(false);
			return;
		}
		await onVerified();
	}

	return (
		<form onSubmit={handleSubmit} className="w-full space-y-4">
			{error && (
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}
			<div className="space-y-2">
				<Label htmlFor="two-factor-code">
					{factor === "totp"
						? tl("Code de l’application d’authentification", "Authenticator App Code")
						: tl("Code de secours", "Backup Code")}
				</Label>
				<Input
					id="two-factor-code"
					value={code}
					onChange={(event) => setCode(event.target.value)}
					inputMode={factor === "totp" ? "numeric" : "text"}
					autoComplete="one-time-code"
					maxLength={factor === "totp" ? TOTP_DIGITS : undefined}
					required
					autoFocus
				/>
			</div>
			<Button type="submit" className="w-full" disabled={loading}>
				{loading ? tl("Vérification…", "Checking…") : (submitLabel ?? tl("Valider", "Confirm"))}
			</Button>
			<Button
				type="button"
				variant="link"
				className="h-auto w-full p-0 text-sm"
				onClick={() => {
					setFactor(factor === "totp" ? "backup" : "totp");
					setCode("");
					setError(null);
				}}
			>
				{factor === "totp"
					? tl("Utiliser un code de secours", "Use a Backup Code")
					: tl("Utiliser l’application d’authentification", "Use the Authenticator App")}
			</Button>
		</form>
	);
}
