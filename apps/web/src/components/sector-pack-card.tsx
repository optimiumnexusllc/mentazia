import { IconPackage } from "@tabler/icons-react";
import { getLocale, tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Checkbox } from "@workspace/ui/components/checkbox";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { useMemo, useState } from "react";
import { type PackLanguage, packQuestions, SECTOR_PACKS } from "@/lib/sector-packs";
import { INDUSTRIES } from "@/marketing/content";
import { updatePromptsFn } from "@/server/prompts";

/**
 * Adds an industry's ready-made questions to a brand in one go. Questions the
 * brand already tracks are shown but not added again; ones holding a "[...]"
 * placeholder start unticked so nothing half-written gets tracked.
 */
export function SectorPackCard({
	brandId,
	existing,
	onAdded,
}: {
	brandId: string;
	existing: readonly string[];
	onAdded: () => void | Promise<void>;
}) {
	const [open, setOpen] = useState(false);
	const [sector, setSector] = useState(SECTOR_PACKS[0].sector);
	const [city, setCity] = useState("");
	const [language, setLanguage] = useState<PackLanguage>(getLocale());
	const [unticked, setUnticked] = useState<Set<string>>(new Set());
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

	const rows = useMemo(() => packQuestions(sector, language, city, existing), [sector, language, city, existing]);
	const selected = rows.filter((row) => !row.tracked && !row.needsEditing && !unticked.has(row.value));
	const name = (slug: string) => {
		const industry = INDUSTRIES.find((i) => i.slug.fr === slug);
		return industry ? industry.name[getLocale()] : slug;
	};
	const industryName = name(sector);

	function toggle(value: string, checked: boolean) {
		setUnticked((current) => {
			const next = new Set(current);
			if (checked) next.delete(value);
			else next.add(value);
			return next;
		});
	}

	async function add() {
		setSaving(true);
		setMessage(null);
		try {
			await updatePromptsFn({
				data: { brandId, prompts: selected.map((row) => ({ value: row.value, enabled: true, tags: [industryName] })) },
			});
			setMessage({
				kind: "ok",
				text: tl(
					`${selected.length} questions ajoutées et suivies dès maintenant.`,
					`${selected.length} questions added and tracked from now on.`,
				),
			});
			setUnticked(new Set());
			await onAdded();
		} catch (error) {
			setMessage({ kind: "error", text: error instanceof Error ? error.message : String(error) });
		} finally {
			setSaving(false);
		}
	}

	if (!open) {
		return (
			<Card>
				<CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
					<div className="flex items-start gap-3">
						<IconPackage className="mt-0.5 size-5 text-primary" />
						<div>
							<p className="font-medium">{tl("Packs sectoriels", "Industry packs")}</p>
							<p className="text-sm text-muted-foreground">
								{tl(
									"Ajoutez en un clic les questions que les clients de votre secteur posent aux IA : 10 secteurs, en français et en anglais, adaptées à votre ville.",
									"Add in one click the questions your industry’s customers ask AI assistants: 10 industries, in French and English, tailored to your city.",
								)}
							</p>
						</div>
					</div>
					<Button variant="outline" onClick={() => setOpen(true)}>
						{tl("Choisir un pack", "Choose a pack")}
					</Button>
				</CardContent>
			</Card>
		);
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconPackage className="size-5 text-primary" />
					{tl("Packs sectoriels", "Industry packs")}
				</CardTitle>
				<CardDescription>
					{tl(
						"Les questions ajoutées sont suivies comme les autres et étiquetées avec le nom du secteur. Vous pourrez les modifier ou les retirer ensuite.",
						"Added questions are tracked like the others and tagged with the industry’s name. You can edit or remove them later.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				<div className="flex flex-wrap gap-2">
					{SECTOR_PACKS.map((pack) => (
						<button
							key={pack.sector}
							type="button"
							aria-pressed={pack.sector === sector}
							onClick={() => {
								setSector(pack.sector);
								setUnticked(new Set());
							}}
							className={
								pack.sector === sector
									? "cursor-pointer rounded-full bg-primary px-3 py-1 text-sm text-primary-foreground"
									: "cursor-pointer rounded-full border px-3 py-1 text-sm hover:border-primary/40"
							}
						>
							{name(pack.sector)}
						</button>
					))}
				</div>
				<div className="flex flex-wrap items-end gap-4">
					<div className="space-y-1.5">
						<Label htmlFor="pack-city">{tl("Ville (facultatif)", "City (optional)")}</Label>
						<Input
							id="pack-city"
							value={city}
							maxLength={60}
							placeholder="Abidjan"
							onChange={(e) => setCity(e.target.value)}
							className="w-56"
						/>
					</div>
					<div className="space-y-1.5">
						<p className="text-sm font-medium">{tl("Langue des questions", "Question language")}</p>
						<div className="inline-flex rounded-md border p-0.5 text-sm">
							{(["fr", "en"] as const).map((value) => (
								<button
									key={value}
									type="button"
									aria-pressed={language === value}
									onClick={() => setLanguage(value)}
									className={
										language === value
											? "cursor-pointer rounded bg-primary px-3 py-1 text-primary-foreground"
											: "cursor-pointer rounded px-3 py-1 text-muted-foreground"
									}
								>
									{value === "fr" ? "Français" : "English"}
								</button>
							))}
						</div>
					</div>
				</div>
				<ul className="divide-y rounded-lg border">
					{rows.map((row) => {
						const id = `pack-${row.value}`;
						const disabled = row.tracked || row.needsEditing;
						return (
							<li key={row.value} className="flex items-center gap-3 px-3 py-2.5 text-sm">
								<Checkbox
									id={id}
									checked={!disabled && !unticked.has(row.value)}
									disabled={disabled}
									onCheckedChange={(checked) => toggle(row.value, checked === true)}
								/>
								<label htmlFor={id} className={disabled ? "flex-1 text-muted-foreground" : "flex-1"}>
									{row.value}
								</label>
								{row.tracked && (
									<span className="text-xs text-muted-foreground">{tl("Déjà suivie", "Already tracked")}</span>
								)}
								{row.needsEditing && (
									<span className="text-xs text-muted-foreground">
										{tl("À personnaliser avant de l’ajouter", "Customize before adding")}
									</span>
								)}
							</li>
						);
					})}
				</ul>
				<div className="flex flex-wrap items-center gap-3">
					<Button onClick={add} disabled={saving || selected.length === 0}>
						{saving
							? tl("Ajout…", "Adding…")
							: tl(`Ajouter ${selected.length} questions`, `Add ${selected.length} questions`)}
					</Button>
					<Button variant="ghost" onClick={() => setOpen(false)}>
						{tl("Fermer", "Close")}
					</Button>
					{message && (
						<p className={message.kind === "ok" ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
							{message.text}
						</p>
					)}
				</div>
			</CardContent>
		</Card>
	);
}
