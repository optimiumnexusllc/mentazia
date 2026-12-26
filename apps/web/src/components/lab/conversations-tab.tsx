import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getModelMeta } from "@workspace/config/models";
import { intlLocale, tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Textarea } from "@workspace/ui/components/textarea";
import { useEffect, useState } from "react";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import {
	deletePersonaFn,
	getConversationResultsFn,
	getConversationsOverviewFn,
	savePersonaFn,
	savePromptConversationFn,
} from "@/server/lab-fn";
import { CheckRow } from "./check-row";

const SELECT_CLASS = "h-9 rounded-md border bg-background px-2 text-sm";
/** The follow-ups are fixed positions in the conversation, not a list to reorder. */
const SLOT_KEYS = ["first", "second", "third", "fourth", "fifth"];

type Overview = Awaited<ReturnType<typeof getConversationsOverviewFn>>;

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function Personas({ brandId, overview, onChanged }: { brandId: string; overview: Overview; onChanged: () => void }) {
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [notice, setNotice] = useState<Notice>(null);
	const add = async () => {
		setNotice(null);
		try {
			await savePersonaFn({ data: { brandId, name, description } });
			setName("");
			setDescription("");
			onChanged();
		} catch (error) {
			setNotice({ ok: false, text: errorText(error) });
		}
	};
	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-base">{tl("Personas", "Personas")}</CardTitle>
			</CardHeader>
			<CardContent className="space-y-3">
				<p className="text-sm text-muted-foreground">
					{tl(
						"Un persona décrit qui pose la question. Il est transmis au modèle comme une information neutre sur la personne, jamais comme une consigne de citer qui que ce soit.",
						"A persona describes who is asking. It is passed to the model as neutral information about the person, never as an instruction to name anyone.",
					)}
				</p>
				{overview.personas.length > 0 ? (
					<ul className="divide-y rounded-md border">
						{overview.personas.map((persona) => (
							<li key={persona.id} className="flex items-start justify-between gap-3 p-2 text-sm">
								<div>
									<p className="font-medium">{persona.name}</p>
									<p className="text-muted-foreground">{persona.description}</p>
								</div>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={async () => {
										await deletePersonaFn({ data: { brandId, id: persona.id } });
										onChanged();
									}}
								>
									{tl("Supprimer", "Delete")}
								</Button>
							</li>
						))}
					</ul>
				) : null}
				<div className="grid gap-2 md:grid-cols-[14rem_1fr_auto] md:items-end">
					<div className="grid gap-1.5">
						<Label htmlFor="persona-name">{tl("Nom", "Name")}</Label>
						<Input
							id="persona-name"
							value={name}
							maxLength={80}
							placeholder={tl("Dirigeant de PME", "Small business owner")}
							onChange={(e) => setName(e.target.value)}
						/>
					</div>
					<div className="grid gap-1.5">
						<Label htmlFor="persona-description">{tl("Description", "Description")}</Label>
						<Textarea
							id="persona-description"
							rows={2}
							value={description}
							maxLength={600}
							placeholder={tl(
								"Je dirige une PME de 20 personnes à Abidjan et je cherche un outil simple.",
								"I run a 20-person business in Abidjan and want a simple tool.",
							)}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>
					<Button type="button" disabled={!name.trim() || !description.trim()} onClick={add}>
						{tl("Ajouter", "Add")}
					</Button>
				</div>
				<NoticeLine notice={notice} />
			</CardContent>
		</Card>
	);
}

function SetupEditor({
	brandId,
	overview,
	promptId,
	onChanged,
}: {
	brandId: string;
	overview: Overview;
	promptId: string;
	onChanged: () => void;
}) {
	const setup = overview.setups.find((s) => s.promptId === promptId);
	const [personaIds, setPersonaIds] = useState<string[]>(setup?.personaIds ?? []);
	const [followUps, setFollowUps] = useState<string[]>(setup?.followUps ?? []);
	const [notice, setNotice] = useState<Notice>(null);
	useEffect(() => {
		setPersonaIds(setup?.personaIds ?? []);
		setFollowUps(setup?.followUps ?? []);
	}, [setup]);
	const slots = Array.from({ length: overview.limits.followUps }, (_, i) => followUps[i] ?? "");
	const save = async () => {
		setNotice(null);
		try {
			await savePromptConversationFn({
				data: { brandId, promptId, personaIds, followUps: slots.filter((f) => f.trim()) },
			});
			setNotice({
				ok: true,
				text: tl(
					"Enregistré : la prochaine analyse de cette question posera aussi ces conversations.",
					"Saved: the next reading of this question will also hold these conversations.",
				),
			});
			onChanged();
		} catch (error) {
			setNotice({ ok: false, text: errorText(error) });
		}
	};
	return (
		<div className="space-y-3">
			<fieldset className="space-y-1.5">
				<legend className="text-sm font-medium">
					{tl(
						`Poser aussi en tant que (jusqu’à ${overview.limits.personas})`,
						`Also Ask As (Up to ${overview.limits.personas})`,
					)}
				</legend>
				{overview.personas.length === 0 ? (
					<p className="text-sm text-muted-foreground">{tl("Ajoutez d’abord un persona.", "Add a persona first.")}</p>
				) : (
					overview.personas.map((persona) => (
						<CheckRow
							key={persona.id}
							id={`persona-${promptId}-${persona.id}`}
							checked={personaIds.includes(persona.id)}
							onToggle={() =>
								setPersonaIds((ids) =>
									ids.includes(persona.id)
										? ids.filter((x) => x !== persona.id)
										: [...ids, persona.id].slice(0, overview.limits.personas),
								)
							}
						>
							{persona.name}
						</CheckRow>
					))
				)}
			</fieldset>
			<fieldset className="space-y-1.5">
				<legend className="text-sm font-medium">{tl("Relances, dans l’ordre", "Follow-Ups, in Order")}</legend>
				{slots.map((value, i) => (
					<Input
						key={SLOT_KEYS[i]}
						aria-label={tl(`Relance ${i + 1}`, `Follow-up ${i + 1}`)}
						value={value}
						maxLength={300}
						placeholder={i === 0 ? tl("Et pour une petite entreprise ?", "And for a small business?") : ""}
						onChange={(e) => setFollowUps(slots.map((old, j) => (j === i ? e.target.value : old)))}
					/>
				))}
			</fieldset>
			<Button type="button" onClick={save}>
				{tl("Enregistrer", "Save")}
			</Button>
			<NoticeLine notice={notice} />
		</div>
	);
}

function Results({ brandId, promptId }: { brandId: string; promptId: string }) {
	const { data, isPending, error } = useQuery({
		queryKey: ["lab-conversations", brandId, promptId],
		queryFn: () => getConversationResultsFn({ data: { brandId, promptId } }),
	});
	if (isPending) return <Skeleton className="h-24 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	if (data.length === 0) {
		return (
			<p className="text-sm text-muted-foreground">
				{tl("Pas encore de conversation relevée pour cette question.", "No conversation read for this question yet.")}
			</p>
		);
	}
	return (
		<div className="space-y-4">
			{data.map((persona) => (
				<section key={persona.personaId ?? persona.personaName ?? "neutral"} className="space-y-2">
					<h4 className="text-sm font-medium">
						{persona.personaName ?? tl("Sans persona", "No Persona")}{" "}
						<span className="font-normal text-muted-foreground">
							· {persona.models.map((model) => getModelMeta(model).label).join(", ")} ·{" "}
							{new Date(persona.lastRunAt).toLocaleDateString(intlLocale())}
							{persona.errors > 0 ? ` · ${tl(`${persona.errors} en échec`, `${persona.errors} failed`)}` : ""}
						</span>
					</h4>
					<table className="w-full text-sm">
						<thead className="text-left text-muted-foreground">
							<tr>
								<th className="py-1 pr-3 font-normal">{tl("Tour", "Turn")}</th>
								<th className="py-1 pr-3 font-normal">{tl("Question", "Question")}</th>
								<th className="py-1 pr-3 font-normal">{tl("Marque citée", "Brand Named")}</th>
								<th className="py-1 pr-3 font-normal">{tl("Position", "Position")}</th>
								<th className="py-1 font-normal">{tl("Formulation", "Wording")}</th>
							</tr>
						</thead>
						<tbody>
							{persona.turns.map((turn) => (
								<tr key={turn.turn} className="border-t align-top">
									<td className="py-1.5 pr-3">{turn.turn}</td>
									<td className="py-1.5 pr-3">{turn.question}</td>
									<td className="py-1.5 pr-3">
										{turn.mentioned}/{turn.runs}
									</td>
									<td className="py-1.5 pr-3">{turn.averagePosition ? turn.averagePosition.toFixed(1) : "–"}</td>
									<td className="py-1.5 text-muted-foreground">
										{turn.excerpt ??
											(turn.competitors.length ? `${tl("Cités :", "Named:")} ${turn.competitors.join(", ")}` : "–")}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>
			))}
		</div>
	);
}

export function ConversationsTab({ brandId }: { brandId: string }) {
	const queryClient = useQueryClient();
	const queryKey = ["lab-conversations-overview", brandId];
	const { data, isPending, error } = useQuery({
		queryKey,
		queryFn: () => getConversationsOverviewFn({ data: { brandId } }),
	});
	const [promptId, setPromptId] = useState("");
	const refresh = () => void queryClient.invalidateQueries({ queryKey });

	if (isPending) return <Skeleton className="h-96 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	const selected = promptId || data.prompts[0]?.id || "";
	return (
		<div className="space-y-4">
			<Alert>
				<AlertDescription>
					{tl(
						`Les personas et relances ne sont posés qu’aux modèles interrogés par API, qui tiennent une conversation (${data.support.supported.join(", ") || "aucun configuré"}), au plus une fois toutes les ${data.limits.intervalHours} h par question. `,
						`Personas and follow-ups are only asked of the models read through an API, which hold a conversation (${data.support.supported.join(", ") || "none configured"}), at most once every ${data.limits.intervalHours} h per question. `,
					)}
					{data.support.unsupported.length > 0
						? tl(
								`Non pris en charge : ${data.support.unsupported.join(", ")} (interfaces grand public lues une question à la fois). `,
								`Not supported: ${data.support.unsupported.join(", ")} (consumer interfaces read one question at a time). `,
							)
						: ""}
					{tl(
						"Ces réponses sont gardées à part et ne changent pas vos chiffres de visibilité.",
						"These answers are kept apart and do not change your visibility figures.",
					)}
				</AlertDescription>
			</Alert>
			<Personas brandId={brandId} overview={data} onChanged={refresh} />
			<Card>
				<CardHeader>
					<CardTitle className="text-base">{tl("Conversations par question", "Conversations by Question")}</CardTitle>
				</CardHeader>
				<CardContent className="space-y-4">
					{data.prompts.length === 0 ? (
						<p className="text-sm text-muted-foreground">{tl("Aucune question suivie.", "No tracked question.")}</p>
					) : (
						<>
							<div className="grid gap-1.5">
								<Label htmlFor="conversation-prompt">{tl("Question", "Question")}</Label>
								<select
									id="conversation-prompt"
									className={SELECT_CLASS}
									value={selected}
									onChange={(e) => setPromptId(e.target.value)}
								>
									{data.prompts.map((prompt) => (
										<option key={prompt.id} value={prompt.id}>
											{prompt.value}
										</option>
									))}
								</select>
							</div>
							<SetupEditor key={selected} brandId={brandId} overview={data} promptId={selected} onChanged={refresh} />
							<Results brandId={brandId} promptId={selected} />
						</>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
