import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { getModelMeta } from "@workspace/config/models";
import { tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { useState } from "react";
import { CopyField } from "@/components/copy-button";
import {
	convertProspectFn,
	deleteProspectFn,
	getProspectFn,
	revokeProspectShareFn,
	shareProspectFn,
} from "@/server/portfolio-fn";
import { percent, shortDate } from "./format";
import { ShareBars } from "./share-bars";

const SHARE_DAYS = ["7", "30", "90"] as const;

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** A public pitch link reaches outside Mentazia: org admins only. */
function AdminOnlyShareNote({ canShare }: { canShare: boolean }) {
	if (canShare) return null;
	return (
		<p className="text-sm text-muted-foreground">
			{tl(
				"Seul un administrateur de l’organisation peut créer ou désactiver le lien.",
				"Only an organization admin can create or disable the link.",
			)}
		</p>
	);
}

export function ProspectDetail({
	organization,
	prospectId,
	canDelete,
	canShare,
	onChanged,
}: {
	organization: { id: string; slug: string };
	prospectId: string;
	canDelete: boolean;
	canShare: boolean;
	onChanged: () => Promise<unknown>;
}) {
	const navigate = useNavigate();
	const input = { organizationId: organization.id, prospectId };
	const query = useQuery({
		queryKey: ["prospect", prospectId],
		queryFn: () => getProspectFn({ data: input }),
	});
	const [days, setDays] = useState<(typeof SHARE_DAYS)[number]>("30");
	const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const shareDisabled = busy || !canShare;

	async function act(work: () => Promise<unknown>) {
		setBusy(true);
		setError(null);
		try {
			await work();
			await Promise.all([query.refetch(), onChanged()]);
		} catch (caught) {
			setError(errorText(caught));
		} finally {
			setBusy(false);
		}
	}

	if (query.isLoading) return <p className="text-sm text-muted-foreground">{tl("Chargement…", "Loading…")}</p>;
	if (!query.data) return <p className="text-sm text-destructive">{errorText(query.error)}</p>;
	const prospect = query.data;
	const summary = prospect.summary;
	const ready = prospect.status === "completed" || prospect.status === "converted";

	return (
		<div className="space-y-5">
			{error && (
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}
			{summary && (
				<div className="grid gap-6 lg:grid-cols-2">
					<div className="space-y-3">
						<p className="text-sm">
							{tl(
								`Cité dans ${percent(summary.visibility)} des ${summary.answers} réponses IA (${prospect.prompts.length} questions, lues le ${shortDate(prospect.completedAt)}).`,
								`Named in ${percent(summary.visibility)} of ${summary.answers} AI answers (${prospect.prompts.length} questions, read on ${shortDate(prospect.completedAt)}).`,
							)}
						</p>
						<ShareBars rows={summary.shareOfVoice.map((row) => ({ ...row, highlight: row.isProspect }))} />
						<ul className="space-y-0.5 text-sm">
							{summary.models.map((row) => (
								<li key={row.model}>
									{getModelMeta(row.model).label} : {percent(row.visibility)}{" "}
									<span className="text-muted-foreground">
										({row.answers} {tl("réponses", "answers")})
									</span>
								</li>
							))}
						</ul>
					</div>
					<div className="space-y-2">
						<h3 className="text-sm font-medium">{tl("Questions posées", "Questions Asked")}</h3>
						<ul className="space-y-1 text-sm">
							{summary.prompts.map((row) => (
								<li key={row.prompt}>
									<span>{row.prompt}</span>{" "}
									<span className="text-muted-foreground">
										{tl(`— cité ${row.mentioned}/${row.answers}`, `— named ${row.mentioned}/${row.answers}`)}
										{row.competitors.length > 0 &&
											tl(
												` ; concurrents : ${row.competitors.join(", ")}`,
												`; competitors: ${row.competitors.join(", ")}`,
											)}
									</span>
								</li>
							))}
						</ul>
					</div>
				</div>
			)}

			{prospect.answerList.length > 0 && (
				<details className="rounded-md border p-3">
					<summary className="cursor-pointer text-sm font-medium">
						{tl(`Lire les ${prospect.answerList.length} réponses`, `Read the ${prospect.answerList.length} answers`)}
					</summary>
					<ul className="mt-3 space-y-3">
						{prospect.answerList.map((answer, index) => (
							<li key={`${answer.prompt}-${answer.model}-${index}`} className="space-y-1 text-sm">
								<p className="font-medium">
									{getModelMeta(answer.model).label} · {answer.prompt}{" "}
									<span className="font-normal text-muted-foreground">
										{answer.brandMentioned ? tl("(cité)", "(named)") : tl("(non cité)", "(not named)")}
									</span>
								</p>
								<p className="whitespace-pre-line text-muted-foreground">{answer.excerpt}</p>
							</li>
						))}
					</ul>
				</details>
			)}

			{ready && (
				<div className="space-y-3 rounded-md border p-4">
					<h3 className="font-medium">{tl("Rapport à partager", "Report to Share")}</h3>
					<p className="text-sm text-muted-foreground">
						{tl(
							"Une page en lecture seule, à vos couleurs (marque blanche), sans le texte des réponses. Le lien expire de lui-même ; en créer un nouveau désactive l’ancien.",
							"A read-only page in your colors (white label), without the answers' text. The link expires on its own; a new link disables the previous one.",
						)}
					</p>
					{prospect.shared && (
						<p className="text-sm">
							{tl(
								`Lien actif jusqu’au ${shortDate(prospect.shareExpiresAt)}, ouvert ${prospect.shareViewCount} fois.`,
								`Link active until ${shortDate(prospect.shareExpiresAt)}, opened ${prospect.shareViewCount} times.`,
							)}
						</p>
					)}
					{link && <CopyField value={link.url} label={tl("Lien du rapport", "Report link")} />}
					<AdminOnlyShareNote canShare={canShare} />
					<div className="flex flex-wrap items-end gap-2">
						<div className="flex flex-col gap-2">
							<Label htmlFor={`share-days-${prospectId}`}>{tl("Durée", "Duration")}</Label>
							<Select
								items={{
									"7": tl("7 jours", "7 days"),
									"30": tl("30 jours", "30 days"),
									"90": tl("90 jours", "90 days"),
								}}
								value={days}
								onValueChange={(value) => setDays(value as (typeof SHARE_DAYS)[number])}
							>
								<SelectTrigger id={`share-days-${prospectId}`} className="w-32">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{SHARE_DAYS.map((value) => (
										<SelectItem key={value} value={value}>
											{tl(`${value} jours`, `${value} days`)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<Button
							type="button"
							disabled={shareDisabled}
							onClick={() =>
								act(async () => setLink(await shareProspectFn({ data: { ...input, days: Number(days) } })))
							}
						>
							{prospect.shared
								? tl("Créer un nouveau lien", "Create a New Link")
								: tl("Créer le lien", "Create the Link")}
						</Button>
						{prospect.shared && (
							<Button
								type="button"
								variant="outline"
								disabled={shareDisabled}
								onClick={() =>
									act(async () => {
										await revokeProspectShareFn({ data: input });
										setLink(null);
									})
								}
							>
								{tl("Désactiver le lien", "Disable the Link")}
							</Button>
						)}
					</div>
				</div>
			)}

			<div className="flex flex-wrap gap-2">
				{prospect.status === "completed" && (
					<Button
						type="button"
						disabled={busy}
						onClick={() =>
							act(async () => {
								const result = await convertProspectFn({ data: input });
								await navigate({
									to: "/app/org/$org/brand/$brand",
									params: { org: organization.slug, brand: result.brandSlug ?? result.brandId },
								});
							})
						}
					>
						{tl("Convertir en client", "Convert to Client")}
					</Button>
				)}
				{canDelete && (
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						onClick={() => {
							if (window.confirm(tl("Supprimer cet audit et son lien ?", "Delete this audit and its link?"))) {
								void act(() => deleteProspectFn({ data: input }));
							}
						}}
					>
						{tl("Supprimer", "Delete")}
					</Button>
				)}
			</div>
			{prospect.status === "completed" && (
				<p className="text-xs text-muted-foreground">
					{tl(
						"Convertir crée une marque suivie (elle compte dans votre offre) avec ces questions et ces concurrents, et reprend les réponses de l’audit comme premier historique.",
						"Converting creates a tracked brand (it counts towards your plan) with these questions and competitors, and keeps the audit's answers as its first history.",
					)}
				</p>
			)}
		</div>
	);
}
