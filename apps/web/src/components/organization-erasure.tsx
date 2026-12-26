/**
 * Erasing an organization: the owner from its settings, an instance administrator
 * from /admin/maintenance. The name must be typed back; the owner also confirms
 * their password.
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
import { useState } from "react";
import type { ErasureOutcome, ErasureRefusal } from "@/server/organization-erasure-core";

function erasureRefusalMessage(refusal: ErasureRefusal): string {
	const messages: Record<ErasureRefusal, string> = {
		"not-found": tl("Cette organisation n’existe plus.", "This organization no longer exists."),
		forbidden: tl(
			"Seuls les administrateurs de l’organisation peuvent la supprimer.",
			"Only the organization’s admins can delete it.",
		),
		impersonated: tl(
			"Impossible pendant une session d’emprunt d’identité.",
			"Not possible while impersonating someone.",
		),
		"self-service-off": tl(
			"Sur cette instance, demandez la suppression à son administrateur.",
			"On this instance, ask its administrator to delete it.",
		),
		confirmation: tl("Le nom saisi ne correspond pas.", "The name you typed doesn’t match."),
		"stale-session": tl(
			"Reconnectez-vous (connexion de moins de 10 minutes requise), puis recommencez.",
			"Sign in again (a sign-in under 10 minutes old is required), then retry.",
		),
		"password-required": tl("Confirmez votre mot de passe.", "Confirm your password."),
		"password-wrong": tl("Mot de passe incorrect.", "Incorrect password."),
		"too-many-attempts": tl(
			"Trop d’essais de mot de passe : réessayez dans 15 minutes.",
			"Too many password attempts: try again in 15 minutes.",
		),
		"payment-pending": tl(
			"Un paiement Mobile Money est en cours : attendez qu’il aboutisse ou expire.",
			"A Mobile Money payment is in progress: wait until it completes or expires.",
		),
		"stripe-unavailable": tl(
			"L’abonnement Stripe ne peut pas être résilié depuis cette instance : contactez le support.",
			"The Stripe subscription can’t be cancelled from this instance: contact support.",
		),
	};
	return messages[refusal];
}

interface EraseDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	organizationName: string;
	/** Instance administrators confirm with the name only. */
	askPassword: boolean;
	erase: (proof: { confirmation: string; password?: string }) => Promise<ErasureOutcome>;
	onErased: () => void | Promise<void>;
}

export function EraseOrganizationDialog({
	open,
	onOpenChange,
	organizationName,
	askPassword,
	erase,
	onErased,
}: EraseDialogProps) {
	const [confirmation, setConfirmation] = useState("");
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const matches = confirmation.trim() === organizationName.trim();

	async function handleErase(event: React.FormEvent) {
		event.preventDefault();
		if (!matches) return;
		setBusy(true);
		setError(null);
		try {
			const outcome = await erase({ confirmation, ...(askPassword && password ? { password } : {}) });
			if (outcome.ok) await onErased();
			else setError(erasureRefusalMessage(outcome.refusal));
		} catch {
			setError(tl("La suppression a échoué. Réessayez.", "The deletion failed. Try again."));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
			<DialogContent>
				<form onSubmit={handleErase} className="space-y-4">
					<DialogHeader>
						<DialogTitle>
							{tl("Supprimer définitivement l’organisation", "Permanently Delete the Organization")}
						</DialogTitle>
						<DialogDescription>
							{tl(
								"Ses marques, prompts, réponses, rapports, membres et clés d’API sont effacés immédiatement, sans retour possible. L’abonnement en cours est résilié. Les pièces de facturation sont conservées pendant la durée légale.",
								"Its brands, prompts, answers, reports, members and API keys are erased at once, for good. The current subscription is cancelled. Billing records are kept for the legally required period.",
							)}
						</DialogDescription>
					</DialogHeader>
					<div className="space-y-2">
						<Label htmlFor="erase-confirmation">
							{tl("Tapez le nom de l’organisation", "Type the Organization’s Name")} :{" "}
							<span className="font-semibold">{organizationName}</span>
						</Label>
						<Input
							id="erase-confirmation"
							value={confirmation}
							onChange={(e) => setConfirmation(e.target.value)}
							autoComplete="off"
						/>
					</div>
					{askPassword && (
						<div className="space-y-2">
							<Label htmlFor="erase-password">{tl("Votre mot de passe", "Your Password")}</Label>
							<Input
								id="erase-password"
								type="password"
								value={password}
								onChange={(e) => setPassword(e.target.value)}
								autoComplete="current-password"
							/>
							<p className="text-xs text-muted-foreground">
								{tl(
									"Sans mot de passe (connexion Google), laissez vide : une connexion de moins de 10 minutes suffit.",
									"Without a password (Google sign-in), leave it empty: a sign-in under 10 minutes old is enough.",
								)}
							</p>
						</div>
					)}
					{error && (
						<p role="alert" className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">
							{error}
						</p>
					)}
					<DialogFooter>
						<Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
							{tl("Annuler", "Cancel")}
						</Button>
						<Button type="submit" variant="destructive" disabled={busy || !matches}>
							{busy ? tl("Suppression…", "Deleting…") : tl("Supprimer définitivement", "Delete Permanently")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
