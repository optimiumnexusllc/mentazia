import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { CountryPicker } from "@/components/markets/market-pickers";

const MAX_COMPETITORS = 5;
const MAX_QUESTIONS = 10;
// One line per question: splits "a\r\nb" and "a\nb" in two, leaves "a b" whole.
const LINE_BREAKS = /\r?\n/;

export interface ProspectFormValue {
	name: string;
	website: string;
	country: string | null;
	competitors: { name: string; domain: string }[];
	prompts: string[];
}

const emptyCompetitor = () => ({ name: "", domain: "" });

export function ProspectForm({
	disabled,
	onSubmit,
}: {
	disabled: boolean;
	onSubmit: (value: ProspectFormValue) => Promise<boolean>;
}) {
	const [name, setName] = useState("");
	const [website, setWebsite] = useState("");
	const [country, setCountry] = useState("");
	const [competitors, setCompetitors] = useState([emptyCompetitor()]);
	const [questions, setQuestions] = useState("");
	const [sending, setSending] = useState(false);
	const prompts = questions
		.split(LINE_BREAKS)
		.map((line) => line.trim())
		.filter(Boolean);

	async function submit(event: React.FormEvent) {
		event.preventDefault();
		setSending(true);
		const done = await onSubmit({
			name,
			website,
			country: country || null,
			competitors: competitors.filter((row) => row.name.trim() || row.domain.trim()),
			prompts,
		});
		setSending(false);
		if (!done) return;
		setName("");
		setWebsite("");
		setCompetitors([emptyCompetitor()]);
		setQuestions("");
	}

	function setCompetitor(index: number, key: "name" | "domain", value: string) {
		setCompetitors((rows) => rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
	}

	return (
		<form onSubmit={submit} className="space-y-4">
			<div className="grid gap-4 sm:grid-cols-3">
				<div className="space-y-2">
					<Label htmlFor="prospect-name">{tl("Nom du prospect", "Prospect Name")}</Label>
					<Input id="prospect-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
				</div>
				<div className="space-y-2">
					<Label htmlFor="prospect-site">{tl("Site", "Website")}</Label>
					<Input
						id="prospect-site"
						value={website}
						onChange={(e) => setWebsite(e.target.value)}
						placeholder="exemple.ci"
						required
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="prospect-country">{tl("Pays des réponses", "Answers' Country")}</Label>
					<CountryPicker id="prospect-country" value={country} onChange={setCountry} />
				</div>
			</div>

			<fieldset className="space-y-2">
				<legend className="text-sm font-medium">
					{tl("Concurrents (facultatif, 5 au plus)", "Competitors (Optional, 5 at Most)")}
				</legend>
				<p className="text-sm text-muted-foreground">
					{tl(
						"Laissez vide pour que l’analyse les propose à partir du site.",
						"Leave empty and the analysis suggests them from the website.",
					)}
				</p>
				{competitors.map((row, index) => (
					<div key={`competitor-${index}`} className="flex flex-wrap gap-2">
						<Input
							aria-label={tl(`Nom du concurrent ${index + 1}`, `Competitor ${index + 1} name`)}
							placeholder={tl("Nom", "Name")}
							value={row.name}
							onChange={(e) => setCompetitor(index, "name", e.target.value)}
							className="w-48"
						/>
						<Input
							aria-label={tl(`Site du concurrent ${index + 1}`, `Competitor ${index + 1} website`)}
							placeholder="concurrent.ci"
							value={row.domain}
							onChange={(e) => setCompetitor(index, "domain", e.target.value)}
							className="w-56"
						/>
					</div>
				))}
				{competitors.length < MAX_COMPETITORS && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => setCompetitors((rows) => [...rows, emptyCompetitor()])}
					>
						{tl("Ajouter un concurrent", "Add a Competitor")}
					</Button>
				)}
			</fieldset>

			<div className="space-y-2">
				<Label htmlFor="prospect-questions">
					{tl("Questions (facultatif, une par ligne, 10 au plus)", "Questions (Optional, One per Line, 10 at Most)")}
				</Label>
				<Textarea
					id="prospect-questions"
					rows={4}
					value={questions}
					onChange={(e) => setQuestions(e.target.value)}
					placeholder={tl("meilleur cabinet comptable à Abidjan", "best accounting firm in Abidjan")}
					aria-invalid={prompts.length > MAX_QUESTIONS}
				/>
				<p className="text-sm text-muted-foreground">
					{prompts.length > MAX_QUESTIONS
						? tl(`${prompts.length} questions : 10 au plus.`, `${prompts.length} questions: 10 at most.`)
						: tl(
								"Vide : l’analyse choisit 10 questions qu’un client poserait à une IA.",
								"Empty: the analysis picks 10 questions a customer would ask an AI.",
							)}
				</p>
			</div>

			<Button type="submit" disabled={disabled || sending || prompts.length > MAX_QUESTIONS}>
				{sending ? tl("Lancement…", "Starting…") : tl("Lancer l’audit", "Start the Audit")}
			</Button>
		</form>
	);
}
