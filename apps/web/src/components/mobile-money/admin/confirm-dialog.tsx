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
import { Spinner } from "@workspace/ui/components/spinner";
import { type ReactNode, useId, useState } from "react";

/** What to type: the subject, prefixed with "LIVE " for anything that moves real money. */
export function confirmationPhrase(subject: string, live: boolean): string {
	return live ? `LIVE ${subject}` : subject;
}

/**
 * A typed confirmation for actions on money or payment settings. The server checks
 * the same phrase, so the dialog is a convenience, not the safeguard.
 */
export function ConfirmDialog({
	open,
	title,
	description,
	subject,
	live,
	actionLabel,
	destructive,
	children,
	onConfirm,
	onClose,
}: {
	open: boolean;
	title: string;
	description: string;
	subject: string;
	live: boolean;
	actionLabel: string;
	destructive?: boolean;
	children?: ReactNode;
	onConfirm: (typed: string) => Promise<void>;
	onClose: () => void;
}) {
	const inputId = useId();
	const [typed, setTyped] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const phrase = confirmationPhrase(subject, live);

	const confirm = async () => {
		setBusy(true);
		setError(null);
		try {
			await onConfirm(typed.trim());
			setTyped("");
			onClose();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={(next) => !next && onClose()}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				{children}
				<div className="space-y-2">
					<Label htmlFor={inputId}>
						{tl("Pour confirmer, tapez", "To confirm, type")} <code className="font-mono">{phrase}</code>
					</Label>
					<Input id={inputId} value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
					{live && (
						<p className="text-sm text-destructive">
							{tl(
								"Mode live : cette action porte sur de l’argent réel.",
								"Live mode: this action involves real money.",
							)}
						</p>
					)}
				</div>
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
				<DialogFooter>
					<Button variant="outline" onClick={onClose} disabled={busy}>
						{tl("Annuler", "Cancel")}
					</Button>
					<Button
						variant={destructive ? "destructive" : "default"}
						disabled={busy || typed.trim() !== phrase}
						onClick={() => void confirm()}
					>
						{busy ? <Spinner /> : null}
						{actionLabel}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
