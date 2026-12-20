import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { useEffect, useRef, useState } from "react";

/** Removing someone takes their access away at once, so it asks first. */
export function ConfirmRemoveButton({ who, onConfirm }: { who: string; onConfirm: () => void }) {
	const [asking, setAsking] = useState(false);
	const cancelRef = useRef<HTMLButtonElement>(null);

	// The button that was clicked is gone, so focus moves to the safe choice.
	useEffect(() => {
		if (asking) cancelRef.current?.focus();
	}, [asking]);

	if (!asking) {
		return (
			<Button
				type="button"
				variant="outline"
				size="sm"
				aria-label={tl(`Retirer ${who}`, `Remove ${who}`)}
				onClick={() => setAsking(true)}
			>
				{tl("Retirer", "Remove")}
			</Button>
		);
	}

	return (
		<div className="flex items-center gap-2">
			<span className="text-sm">{tl(`Retirer ${who} de l’équipe ?`, `Remove ${who} from the team?`)}</span>
			<Button
				type="button"
				variant="destructive"
				size="sm"
				onClick={() => {
					setAsking(false);
					onConfirm();
				}}
			>
				{tl("Confirmer", "Confirm")}
			</Button>
			<Button ref={cancelRef} type="button" variant="outline" size="sm" onClick={() => setAsking(false)}>
				{tl("Annuler", "Cancel")}
			</Button>
		</div>
	);
}
