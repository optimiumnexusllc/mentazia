import { IconCheck, IconCopy, IconX } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@workspace/ui/components/input-group";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useState } from "react";

type CopyOutcome = "copied" | "failed";

const OUTCOME_SHOWN_MS = 2_000;

/** The clipboard is missing outside secure contexts and can refuse, so "copied" is only said once it is true. */
export async function copyText(
	value: string,
	clipboard: Pick<Clipboard, "writeText"> | undefined = globalThis.navigator?.clipboard,
): Promise<CopyOutcome> {
	try {
		if (!clipboard) return "failed";
		await clipboard.writeText(value);
		return "copied";
	} catch {
		return "failed";
	}
}

export function copyButtonLabel(outcome: CopyOutcome | null, label?: string): string {
	if (outcome === "copied") return tl("Copié", "Copied");
	if (outcome === "failed") return tl("Copie impossible, sélectionnez le texte", "Couldn’t copy, select the text");
	return label ? tl(`Copier ${label}`, `Copy ${label}`) : tl("Copier", "Copy");
}

export function CopyButton({ value, label, className }: { value: string; label?: string; className?: string }) {
	const [outcome, setOutcome] = useState<CopyOutcome | null>(null);

	useEffect(() => {
		if (!outcome) return;
		const timer = setTimeout(() => setOutcome(null), OUTCOME_SHOWN_MS);
		return () => clearTimeout(timer);
	}, [outcome]);

	const text = copyButtonLabel(outcome, label);
	return (
		<InputGroupButton
			size="icon-xs"
			className={className}
			aria-label={text}
			title={text}
			onClick={async () => setOutcome(await copyText(value))}
		>
			{outcome === "copied" ? <IconCheck /> : outcome === "failed" ? <IconX /> : <IconCopy />}
		</InputGroupButton>
	);
}

export function CopyField({ value, label, className }: { value: string; label: string; className?: string }) {
	return (
		<InputGroup className={cn("bg-background", className)}>
			<InputGroupInput
				readOnly
				value={value}
				aria-label={label}
				className="font-mono text-sm"
				onFocus={(event) => event.currentTarget.select()}
			/>
			<InputGroupAddon align="inline-end">
				<CopyButton value={value} label={label.toLocaleLowerCase()} />
			</InputGroupAddon>
		</InputGroup>
	);
}
