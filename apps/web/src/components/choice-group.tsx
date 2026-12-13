import { cn } from "@workspace/ui/lib/utils";

/** A row of mutually exclusive options; the pressed state, not color alone, says which is chosen. */
export function ChoiceGroup<T extends string | number>({
	value,
	options,
	onChange,
	label,
	disabled,
}: {
	value: T;
	options: Array<{ value: T; label: string }>;
	onChange: (value: T) => void;
	label?: string;
	disabled?: boolean;
}) {
	return (
		<fieldset className="inline-flex min-w-0 flex-wrap rounded-md border p-0.5">
			{label && <legend className="sr-only">{label}</legend>}
			{options.map((option) => (
				<button
					key={String(option.value)}
					type="button"
					aria-pressed={option.value === value}
					disabled={disabled}
					onClick={() => onChange(option.value)}
					className={cn(
						"cursor-pointer rounded px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-60",
						option.value === value
							? "bg-primary text-primary-foreground"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					{option.label}
				</button>
			))}
		</fieldset>
	);
}
