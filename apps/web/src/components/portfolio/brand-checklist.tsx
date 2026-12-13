import { tl } from "@workspace/i18n";
import { Checkbox } from "@workspace/ui/components/checkbox";
import { useId } from "react";

/** The brands a client may open, as a list of checkboxes in a labelled group. */
export function BrandChecklist({
	brands,
	value,
	onChange,
	legend,
}: {
	brands: { id: string; name: string }[];
	value: string[];
	onChange: (next: string[]) => void;
	legend?: string;
}) {
	const id = useId();
	if (brands.length === 0) {
		return <p className="text-sm text-muted-foreground">{tl("Aucune marque dans l’organisation.", "No brand yet.")}</p>;
	}
	return (
		<fieldset className="space-y-2">
			<legend className="text-sm font-medium">{legend ?? tl("Marques visibles", "Visible Brands")}</legend>
			<div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-2">
				{brands.map((brand) => {
					const checkboxId = `${id}-${brand.id}`;
					const checked = value.includes(brand.id);
					return (
						<label key={brand.id} htmlFor={checkboxId} className="flex items-center gap-2 text-sm">
							<Checkbox
								id={checkboxId}
								checked={checked}
								onCheckedChange={(next) =>
									onChange(next ? [...value, brand.id] : value.filter((brandId) => brandId !== brand.id))
								}
							/>
							<span className="truncate">{brand.name}</span>
						</label>
					);
				})}
			</div>
		</fieldset>
	);
}
