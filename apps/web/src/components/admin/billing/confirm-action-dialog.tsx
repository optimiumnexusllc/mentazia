/**
 * The last step before an action changes the Stripe configuration. In test mode it only asks to confirm; in
 * live mode it asks for the word LIVE and the account password, which the server checks again. Each opening
 * draws a new attempt id for Stripe's idempotency keys: retrying inside the dialog reuses it, a new opening
 * never replays an earlier action.
 */

import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { v4 } from "uuid";

export interface LiveProofs {
	confirmation?: string;
	password?: string;
	attempt: string;
}

export function ConfirmActionDialog({
	open,
	mode,
	title,
	actionLabel,
	busy,
	error,
	children,
	onConfirm,
	onClose,
}: {
	open: boolean;
	mode: "test" | "live";
	title: string;
	actionLabel: string;
	busy: boolean;
	error: string | null;
	children: ReactNode;
	onConfirm: (proofs: LiveProofs) => void;
	onClose: () => void;
}) {
	const [confirmation, setConfirmation] = useState("");
	const [password, setPassword] = useState("");
	const [attempt, setAttempt] = useState(() => v4());
	useEffect(() => {
		if (open) setAttempt(v4());
	}, [open]);
	const confirmationId = useId();
	const passwordId = useId();
	const live = mode === "live";
	const ready = !live || confirmation.trim() === "LIVE";

	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (!ready || busy) return;
		onConfirm(live ? { confirmation: confirmation.trim(), password, attempt } : { attempt });
		setPassword("");
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) {
					setConfirmation("");
					setPassword("");
					onClose();
				}
			}}
		>
			<DialogContent className="sm:max-w-lg">
				<form onSubmit={submit} className="space-y-4">
					<DialogHeader>
						<DialogTitle>{title}</DialogTitle>
						<DialogDescription>
							{live
								? tl(
										"Mode live : cette action touche votre vrai compte Stripe et les paiements de vos clients.",
										"Live mode: this action changes your real Stripe account and your customers’ payments.",
									)
								: tl("Mode test : aucun paiement réel n’est concerné.", "Test mode: no real payment is affected.")}
						</DialogDescription>
					</DialogHeader>
					<div className="space-y-2 text-sm">{children}</div>
					{live ? (
						<div className="space-y-3 rounded-md border border-red-300 bg-red-50 p-3">
							<div className="space-y-1">
								<Label htmlFor={confirmationId}>{tl("Tapez LIVE pour confirmer", "Type LIVE to Confirm")}</Label>
								<Input
									id={confirmationId}
									value={confirmation}
									onChange={(event) => setConfirmation(event.target.value)}
									autoComplete="off"
									spellCheck={false}
									required
								/>
							</div>
							<div className="space-y-1">
								<Label htmlFor={passwordId}>{tl("Votre mot de passe", "Your Password")}</Label>
								<Input
									id={passwordId}
									type="password"
									value={password}
									onChange={(event) => setPassword(event.target.value)}
									autoComplete="current-password"
								/>
								<p className="text-xs text-muted-foreground">
									{tl(
										"Si vous vous connectez uniquement avec Google, laissez vide : une connexion de moins de 10 minutes suffit.",
										"If you sign in with Google only, leave it empty: a sign-in under 10 minutes old is enough.",
									)}
								</p>
							</div>
						</div>
					) : null}
					<p role="alert" className="min-h-5 text-sm text-destructive">
						{error ?? ""}
					</p>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose} disabled={busy}>
							{tl("Annuler", "Cancel")}
						</Button>
						<Button type="submit" variant={live ? "destructive" : "default"} disabled={!ready || busy}>
							{busy ? tl("En cours…", "Working…") : actionLabel}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
