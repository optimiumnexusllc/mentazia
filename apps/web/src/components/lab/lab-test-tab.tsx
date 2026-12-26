import { IconFlask } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getModelMeta } from "@workspace/config/models";
import { intlLocale, tl } from "@workspace/i18n";
import type { LabResult, VariantStats } from "@workspace/lib/lab/simulate";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { useClientReadOnly } from "@/hooks/use-organizations";
import { createLabTestFn, deleteLabTestFn, getLabOverviewFn, getLabTestFn, loadLivePageFn } from "@/server/lab-fn";
import { CheckRow } from "./check-row";

const SELECT_CLASS = "h-9 rounded-md border bg-background px-2 text-sm";
const POLL_MS = 4000;
const DEFAULT_TRIALS = 3;
const PERCENT = 100;
/** Mirrors `plannedCalls` in the lab library: a baseline doubles the trials. */
const VERSIONS_WITH_BASELINE = 2;

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((PERCENT * part) / whole)} %` : "–");

export function SimulationNotice() {
	return (
		<Alert>
			<IconFlask className="h-4 w-4" />
			<AlertTitle>{tl("C’est une simulation", "This Is a Simulation")}</AlertTitle>
			<AlertDescription>
				{tl(
					"Nous donnons au modèle, comme s’il venait de faire sa recherche, votre page et les pages que les IA citent aujourd’hui pour cette question. Les vrais moteurs choisissent eux-mêmes leurs résultats, peuvent ne jamais lire votre page, et changent souvent. Un bon score ici augmente vos chances ; il ne garantit pas d’être cité.",
					"We hand the model, as if it had just searched, your page and the pages AI cites today for this question. Real engines pick their own results, may never read your page, and change often. A good score here improves your odds; it does not guarantee a citation.",
				)}
			</AlertDescription>
		</Alert>
	);
}

function plannedCalls(questions: number, models: number, trials: number, baseline: boolean): number {
	return questions * (models * trials * (baseline ? VERSIONS_WITH_BASELINE : 1) + 1);
}

type Overview = Awaited<ReturnType<typeof getLabOverviewFn>>;

function NewTestForm({
	brandId,
	overview,
	onCreated,
}: {
	brandId: string;
	overview: Overview;
	onCreated: (id: string) => void;
}) {
	const readOnly = useClientReadOnly();
	const engines = overview.models.map((model) => getModelMeta(model).label).join(", ");
	const [draftId, setDraftId] = useState("");
	const [title, setTitle] = useState("");
	const [url, setUrl] = useState("");
	const [text, setText] = useState("");
	const [baselineUrl, setBaselineUrl] = useState("");
	const [baselineText, setBaselineText] = useState("");
	const [promptIds, setPromptIds] = useState<string[]>([]);
	const [freeQuestion, setFreeQuestion] = useState("");
	const [trials, setTrials] = useState(DEFAULT_TRIALS);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);

	const questions = [
		...overview.prompts.filter((p) => promptIds.includes(p.id)).map((p) => ({ text: p.value, promptId: p.id })),
		...(freeQuestion.trim() ? [{ text: freeQuestion.trim(), promptId: null }] : []),
	].slice(0, overview.limits.questions);
	const calls = plannedCalls(questions.length, overview.models.length, trials, Boolean(baselineText.trim()));
	const left = overview.allowance.limit === null ? null : overview.allowance.limit - overview.allowance.used;
	const hasPage = Boolean(draftId) || Boolean(text.trim());

	const toggle = (id: string) =>
		setPromptIds((ids) =>
			ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(0, overview.limits.questions),
		);

	const loadBaseline = async () => {
		setNotice(null);
		try {
			const page = await loadLivePageFn({ data: { brandId, url: baselineUrl.trim() } });
			setBaselineText(page.text);
		} catch (error) {
			setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
		}
	};

	const submit = async () => {
		setBusy(true);
		setNotice(null);
		try {
			const { id } = await createLabTestFn({
				data: {
					brandId,
					page: { title: title.trim() || tl("Page testée", "Tested page"), url: url.trim() || null, text },
					baseline: baselineText.trim()
						? { title: tl("Version actuelle", "Current version"), url: baselineUrl.trim() || null, text: baselineText }
						: null,
					draftId: draftId || null,
					questions,
					trials,
				},
			});
			setNotice({
				ok: true,
				text: tl(
					"Test lancé : les résultats arrivent dans une minute environ.",
					"Test started: results arrive in about a minute.",
				),
			});
			onCreated(id);
		} catch (error) {
			setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
		} finally {
			setBusy(false);
		}
	};

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-base">{tl("Nouveau test", "New Test")}</CardTitle>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="grid gap-2">
					<Label htmlFor="lab-draft">{tl("Brouillon de contenu", "Content Draft")}</Label>
					<select id="lab-draft" className={SELECT_CLASS} value={draftId} onChange={(e) => setDraftId(e.target.value)}>
						<option value="">{tl("Aucun : je colle ma page", "None: I paste my page")}</option>
						{overview.drafts.map((draft) => (
							<option key={draft.id} value={draft.id}>
								{draft.title}
							</option>
						))}
					</select>
				</div>
				{draftId ? null : (
					<div className="grid gap-3 md:grid-cols-2">
						<div className="grid gap-2">
							<Label htmlFor="lab-title">{tl("Titre de la page", "Page Title")}</Label>
							<Input id="lab-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
						</div>
						<div className="grid gap-2">
							<Label htmlFor="lab-url">{tl("Adresse prévue (facultatif)", "Planned Address (Optional)")}</Label>
							<Input
								id="lab-url"
								value={url}
								maxLength={2000}
								placeholder="https://"
								onChange={(e) => setUrl(e.target.value)}
							/>
						</div>
						<div className="grid gap-2 md:col-span-2">
							<Label htmlFor="lab-text">{tl("Texte de la page", "Page Text")}</Label>
							<Textarea
								id="lab-text"
								rows={8}
								value={text}
								maxLength={60_000}
								onChange={(e) => setText(e.target.value)}
							/>
						</div>
					</div>
				)}
				<fieldset className="grid gap-2">
					<legend className="text-sm font-medium">
						{tl("Version actuelle, pour comparer (facultatif)", "Current Version, to Compare (Optional)")}
					</legend>
					<div className="flex flex-wrap gap-2">
						<Input
							aria-label={tl("Adresse de la page actuelle sur votre site", "Address of the current page on your site")}
							className="max-w-md"
							value={baselineUrl}
							placeholder="https://"
							onChange={(e) => setBaselineUrl(e.target.value)}
						/>
						<Button type="button" variant="outline" disabled={!baselineUrl.trim()} onClick={loadBaseline}>
							{tl("Lire la page", "Read the Page")}
						</Button>
					</div>
					<Textarea
						aria-label={tl("Texte de la version actuelle", "Text of the current version")}
						rows={4}
						value={baselineText}
						maxLength={60_000}
						onChange={(e) => setBaselineText(e.target.value)}
					/>
				</fieldset>
				<fieldset className="grid gap-2">
					<legend className="text-sm font-medium">
						{tl(`Questions (jusqu’à ${overview.limits.questions})`, `Questions (Up to ${overview.limits.questions})`)}
					</legend>
					<div className="max-h-48 space-y-1.5 overflow-y-auto rounded-md border p-2">
						{overview.prompts.map((prompt) => (
							<CheckRow
								key={prompt.id}
								id={`lab-q-${prompt.id}`}
								checked={promptIds.includes(prompt.id)}
								onToggle={() => toggle(prompt.id)}
							>
								{prompt.value}
							</CheckRow>
						))}
					</div>
					<Input
						aria-label={tl("Autre question", "Other question")}
						placeholder={tl("Ou une autre question…", "Or another question…")}
						value={freeQuestion}
						maxLength={300}
						onChange={(e) => setFreeQuestion(e.target.value)}
					/>
				</fieldset>
				<div className="flex flex-wrap items-end gap-4">
					<div className="grid gap-2">
						<Label htmlFor="lab-trials">{tl("Essais par modèle", "Trials per Model")}</Label>
						<select
							id="lab-trials"
							className={SELECT_CLASS}
							value={trials}
							onChange={(e) => setTrials(Number(e.target.value))}
						>
							{Array.from({ length: overview.limits.trials }, (_, i) => i + 1).map((n) => (
								<option key={n} value={n}>
									{n}
								</option>
							))}
						</select>
					</div>
					<p className="text-sm text-muted-foreground">
						{tl(
							`${calls} appels (${engines || "aucun modèle"})${left === null ? "" : ` · ${left} restants ce mois-ci`}`,
							`${calls} calls (${engines || "no model"})${left === null ? "" : ` · ${left} left this month`}`,
						)}
					</p>
					<Button
						type="button"
						disabled={readOnly || busy || !hasPage || questions.length === 0 || overview.models.length === 0}
						onClick={submit}
					>
						{tl("Lancer le test", "Run the Test")}
					</Button>
				</div>
				<NoticeLine notice={notice} />
			</CardContent>
		</Card>
	);
}

function StatCell({ stats, pick }: { stats: VariantStats | null; pick: (s: VariantStats) => number }) {
	if (!stats) return <span className="text-muted-foreground">–</span>;
	return <span>{pct(pick(stats), stats.trials)}</span>;
}

function ResultView({ result }: { result: LabResult }) {
	return (
		<div className="space-y-6">
			{result.questions.map((question) => (
				<section key={question.question} className="space-y-3">
					<h3 className="font-medium">« {question.question} »</h3>
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-left text-muted-foreground">
								<tr>
									<th className="py-1 pr-3 font-normal">{tl("Modèle", "Model")}</th>
									<th className="py-1 pr-3 font-normal">{tl("Page citée", "Page Cited")}</th>
									<th className="py-1 pr-3 font-normal">{tl("Avant", "Before")}</th>
									<th className="py-1 pr-3 font-normal">{tl("Marque nommée", "Brand Named")}</th>
									<th className="py-1 pr-3 font-normal">{tl("Avant", "Before")}</th>
									<th className="py-1 pr-3 font-normal">{tl("Recommandée", "Recommended")}</th>
									<th className="py-1 pr-3 font-normal">{tl("Position", "Position")}</th>
									<th className="py-1 font-normal">{tl("Source préférée", "Preferred Source")}</th>
								</tr>
							</thead>
							<tbody>
								{question.models.map((model) => (
									<tr key={model.model} className="border-t align-top">
										<td className="py-1.5 pr-3 font-medium">{model.model}</td>
										<td className="py-1.5 pr-3">
											<StatCell stats={model.tested} pick={(s) => s.cited} />
										</td>
										<td className="py-1.5 pr-3 text-muted-foreground">
											<StatCell stats={model.baseline} pick={(s) => s.cited} />
										</td>
										<td className="py-1.5 pr-3">
											<StatCell stats={model.tested} pick={(s) => s.mentioned} />
										</td>
										<td className="py-1.5 pr-3 text-muted-foreground">
											<StatCell stats={model.baseline} pick={(s) => s.mentioned} />
										</td>
										<td className="py-1.5 pr-3">
											<StatCell stats={model.tested} pick={(s) => s.recommended} />
										</td>
										<td className="py-1.5 pr-3">
											{model.tested.averagePosition ? model.tested.averagePosition.toFixed(1) : "–"}
										</td>
										<td className="max-w-[16rem] break-words py-1.5 text-muted-foreground">
											{model.tested.preferred?.url ?? "–"}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					{question.models.flatMap((m) => m.tested.excerpts).length > 0 ? (
						<div className="space-y-1">
							<p className="text-xs text-muted-foreground">{tl("Formulations obtenues", "Wording Obtained")}</p>
							{question.models.flatMap((m) =>
								m.tested.excerpts.map((excerpt) => (
									<blockquote key={`${m.model}-${excerpt}`} className="border-l-2 pl-3 text-sm italic">
										{excerpt} <span className="not-italic text-muted-foreground">— {m.model}</span>
									</blockquote>
								)),
							)}
						</div>
					) : null}
					<div className="rounded-lg bg-muted/50 p-3 text-sm">
						<p className="font-medium">{tl("Pourquoi", "Why")}</p>
						<p className="text-muted-foreground">{question.explanation}</p>
						{question.suggestions.length > 0 ? (
							<ul className="mt-2 list-disc pl-5">
								{question.suggestions.map((suggestion) => (
									<li key={suggestion}>{suggestion}</li>
								))}
							</ul>
						) : null}
					</div>
					{question.sources.length > 0 ? (
						<p className="text-xs text-muted-foreground">
							{tl("Pages concurrentes données au modèle : ", "Competing pages given to the model: ")}
							{question.sources.map((s) => s.url).join(", ")}
						</p>
					) : (
						<p className="text-xs text-muted-foreground">
							{tl(
								"Aucune page citée lisible pour cette question : le modèle n’avait que votre page.",
								"No readable cited page for this question: the model only had your page.",
							)}
						</p>
					)}
				</section>
			))}
		</div>
	);
}

const STATUS_LABEL: Record<string, () => string> = {
	pending: () => tl("En attente", "Pending"),
	running: () => tl("En cours", "Running"),
	done: () => tl("Terminé", "Done"),
	failed: () => tl("Échec", "Failed"),
};

function TestBody({ test }: { test: Awaited<ReturnType<typeof getLabTestFn>> }) {
	if (test.status === "failed") {
		return (
			<p className="text-sm text-destructive">
				{tl(
					"Le test a échoué ; les appels réservés vous ont été rendus.",
					"The test failed; the reserved calls were given back.",
				)}{" "}
				{test.error}
			</p>
		);
	}
	if (test.result) return <ResultView result={test.result} />;
	return (
		<p className="text-sm text-muted-foreground" role="status">
			{tl(
				`Interrogation des modèles (${test.trials} essais par modèle)…`,
				`Asking the models (${test.trials} trials per model)…`,
			)}
		</p>
	);
}

function TestDetail({ brandId, id, onDeleted }: { brandId: string; id: string; onDeleted: () => void }) {
	const { data, error } = useQuery({
		queryKey: ["lab-test", brandId, id],
		queryFn: () => getLabTestFn({ data: { brandId, id } }),
		refetchInterval: (query) =>
			query.state.data && ["done", "failed"].includes(query.state.data.status) ? false : POLL_MS,
	});
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	if (!data) return <Skeleton className="h-40 w-full" />;
	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-2">
				<CardTitle className="text-base">
					{data.page.title} <Badge variant="outline">{STATUS_LABEL[data.status]?.() ?? data.status}</Badge>
				</CardTitle>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onClick={async () => {
						await deleteLabTestFn({ data: { brandId, id } });
						onDeleted();
					}}
				>
					{tl("Supprimer", "Delete")}
				</Button>
			</CardHeader>
			<CardContent>
				<TestBody test={data} />
			</CardContent>
		</Card>
	);
}

export function LabTestTab({ brandId }: { brandId: string }) {
	const queryClient = useQueryClient();
	const queryKey = ["lab-overview", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getLabOverviewFn({ data: { brandId } }) });
	const [selected, setSelected] = useState<string | null>(null);
	const refresh = () => queryClient.invalidateQueries({ queryKey });

	if (isPending) return <Skeleton className="h-96 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	return (
		<div className="space-y-4">
			<SimulationNotice />
			<p className="text-sm text-muted-foreground">
				{data.allowance.limit === null
					? tl(`${data.allowance.used} appels ce mois-ci.`, `${data.allowance.used} calls this month.`)
					: tl(
							`${data.allowance.used} appels sur ${data.allowance.limit} utilisés ce mois-ci.`,
							`${data.allowance.used} of ${data.allowance.limit} calls used this month.`,
						)}
			</p>
			<NewTestForm
				brandId={brandId}
				overview={data}
				onCreated={(id) => {
					setSelected(id);
					void refresh();
				}}
			/>
			{selected ? (
				<TestDetail
					brandId={brandId}
					id={selected}
					onDeleted={() => {
						setSelected(null);
						void refresh();
					}}
				/>
			) : null}
			{data.tests.length > 0 ? (
				<Card>
					<CardHeader>
						<CardTitle className="text-base">{tl("Tests précédents", "Previous Tests")}</CardTitle>
					</CardHeader>
					<CardContent>
						<ul className="divide-y">
							{data.tests.map((test) => (
								<li key={test.id} className="flex items-center justify-between gap-3 py-2 text-sm">
									<button
										type="button"
										className="text-left underline-offset-2 hover:underline"
										onClick={() => setSelected(test.id)}
									>
										{test.page.title}
									</button>
									<span className="text-muted-foreground">
										{STATUS_LABEL[test.status]?.() ?? test.status} ·{" "}
										{new Date(test.createdAt).toLocaleDateString(intlLocale())}
									</span>
								</li>
							))}
						</ul>
					</CardContent>
				</Card>
			) : null}
		</div>
	);
}
