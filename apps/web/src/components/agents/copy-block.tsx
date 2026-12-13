import { IconCheck, IconCopy } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { useState } from "react";

const COPIED_MS = 2000;

/** A snippet to paste elsewhere, with its own copy button. */
export function CopyBlock({ title, value }: { title: string; value: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="space-y-1.5">
			<div className="flex items-center justify-between gap-2">
				<p className="text-sm font-medium">{title}</p>
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={async () => {
						await navigator.clipboard.writeText(value);
						setCopied(true);
						setTimeout(() => setCopied(false), COPIED_MS);
					}}
				>
					{copied ? <IconCheck /> : <IconCopy />}
					{copied ? tl("Copié", "Copied") : tl("Copier", "Copy")}
				</Button>
			</div>
			<pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg border bg-muted/40 p-3 text-xs">
				{value}
			</pre>
		</div>
	);
}
