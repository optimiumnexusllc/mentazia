import { Checkbox } from "@workspace/ui/components/checkbox";
import { Label } from "@workspace/ui/components/label";
import type { ReactNode } from "react";

/** A checkbox with its own label, tied by id so the whole line is clickable and announced. */
export function CheckRow({
	id,
	checked,
	onToggle,
	children,
}: {
	id: string;
	checked: boolean;
	onToggle: () => void;
	children: ReactNode;
}) {
	return (
		<div className="flex items-start gap-2">
			<Checkbox id={id} checked={checked} onCheckedChange={onToggle} className="mt-0.5" />
			<Label htmlFor={id} className="text-sm font-normal leading-snug">
				{children}
			</Label>
		</div>
	);
}
