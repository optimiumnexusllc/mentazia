/**
 * Étude de cas: the brand's administrators decide whether Mentazia may publish a before/after study of their
 * results, named or anonymized, and can take it back at any time. Members see the studies prepared for them.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { ANONYMIZED_LABEL_MAX, consentText } from "@workspace/lib/proof/case-study";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Checkbox } from "@workspace/ui/components/checkbox";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { CaseStudyPeriods, CaseStudyView } from "@/components/proof/case-study-view";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import {
	type ConsentInfo,
	getBrandCaseStudyFn,
	grantCaseStudyConsentFn,
	type StudyInfo,
	withdrawCaseStudyConsentFn,
} from "@/server/case-studies-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/case-study")({
	staticData: { crumb: "Étude de cas" },
	head: pageHead({ description: "Autoriser ou refuser la publication d’une étude de cas sur vos résultats." }),
	component: CaseStudyPage,
});

const locale = () => (getLocale() === "en" ? "en" : "fr");

function dateLabel(iso: string): string {
	return new Date(iso).toLocaleDateString(locale() === "en" ? "en-GB" : "fr-FR", { dateStyle: "long" });
}

function statusLabel(status: string): string {
	if (status === "published") return tl("Publiée sur mentazia.com", "Published on mentazia.com");
	if (status === "unpublished") return tl("Retirée du site", "Taken off the site");
	return tl("Brouillon, non publié", "Draft, not published");
}

function CaseStudyPage() {
	const brandId = useBrandId();
	const queryKey = ["case-study", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getBrandCaseStudyFn({ data: { brandId } }) });
	return (
		<PageHeader
			title={tl("Étude de cas", "Case Study")}
			subtitle={tl(
				"Vos résultats peuvent servir d’exemple, seulement si vous le décidez : nommé ou anonyme, avec de vrais chiffres, et retirable à tout moment.",
				"Your results can serve as an example, only if you decide so: named or anonymous, with real figures, and removable at any time.",
			)}
		>
			{isPending ? (
				<Skeleton className="h-80 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<div className="space-y-6">
					<ConsentCard brandId={brandId} brandName={data.brandName} consent={data.consent} queryKey={queryKey} />
					{data.studies.map((study) => (
						<StudyCard key={study.id} study={study} />
					))}
				</div>
			)}
		</PageHeader>
	);
}

function ConsentCard({
	brandId,
	brandName,
	consent,
	queryKey,
}: {
	brandId: string;
	brandName: string;
	consent: ConsentInfo | null;
	queryKey: unknown[];
}) {
	const queryClient = useQueryClient();
	const active = consent && !consent.withdrawnAt;
	const [naming, setNaming] = useState<"named" | "anonymized">(consent?.naming ?? "anonymized");
	const [label, setLabel] = useState(consent?.anonymizedLabel ?? "");
	const [agreed, setAgreed] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const labelValid = naming === "named" || label.trim().length >= 3;

	const act = async (action: () => Promise<unknown>, done: string) => {
		setBusy(true);
		setMessage(null);
		try {
			await action();
			await queryClient.invalidateQueries({ queryKey });
			setMessage({ ok: true, text: done });
			setAgreed(false);
		} catch (err) {
			setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};

	const grant = () =>
		act(
			() =>
				grantCaseStudyConsentFn({
					data:
						naming === "named"
							? { brandId, naming, agreed: true }
							: { brandId, naming, anonymizedLabel: label.trim(), agreed: true },
				}),
			tl(
				"Accord enregistré. L’équipe Mentazia peut préparer l’étude.",
				"Consent saved. The Mentazia team can prepare the study.",
			),
		);
	const withdraw = () =>
		act(
			() => withdrawCaseStudyConsentFn({ data: { brandId } }),
			tl("Accord retiré : aucune étude n’est plus publiée.", "Consent withdrawn: no study is published any more."),
		);

	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Votre Accord", "Your Consent")}</CardTitle>
				<CardDescription>
					{active
						? tl(
								`Donné le ${dateLabel(consent.grantedAt)} par ${consent.grantedByEmail}.`,
								`Given on ${dateLabel(consent.grantedAt)} by ${consent.grantedByEmail}.`,
							)
						: tl(
								"Aucune étude n’est publiée sans votre accord. Seuls les administrateurs de la marque peuvent le donner.",
								"No study is published without your consent. Only the brand’s administrators can give it.",
							)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				{active ? (
					<blockquote className="border-l-2 border-indigo-300 pl-4 text-sm text-muted-foreground">
						{consent.consentText}
					</blockquote>
				) : null}
				<fieldset className="space-y-3">
					<legend className="text-sm font-medium">{tl("Comment vous nommer", "How to Name You")}</legend>
					<div className="grid gap-2 sm:grid-cols-2">
						{(
							[
								{
									value: "anonymized",
									title: tl("De façon anonyme", "Anonymously"),
									text: tl(
										"Une description de votre choix, sans nom, logo ni site.",
										"A description of your choice, without name, logo or site.",
									),
								},
								{
									value: "named",
									title: tl(`Sous le nom « ${brandName} »`, `As “${brandName}”`),
									text: tl(
										"Votre nom et l’adresse de votre site figurent dans l’étude.",
										"Your name and site address appear in the study.",
									),
								},
							] as const
						).map((option) => (
							<label
								key={option.value}
								className="flex cursor-pointer gap-3 rounded-lg border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5"
							>
								<input
									type="radio"
									name="case-study-naming"
									value={option.value}
									checked={naming === option.value}
									onChange={() => setNaming(option.value)}
									className="mt-1"
								/>
								<span>
									<span className="block text-sm font-medium">{option.title}</span>
									<span className="block text-sm text-muted-foreground">{option.text}</span>
								</span>
							</label>
						))}
					</div>
				</fieldset>
				{naming === "anonymized" ? (
					<div className="space-y-1.5">
						<Label htmlFor="case-study-label">{tl("Description publiée", "Published Description")}</Label>
						<Input
							id="case-study-label"
							value={label}
							maxLength={ANONYMIZED_LABEL_MAX}
							placeholder={tl("Une banque d’Afrique de l’Ouest", "A West African bank")}
							onChange={(event) => setLabel(event.target.value)}
						/>
						<p className="text-xs text-muted-foreground">
							{tl(
								"Choisissez une description qui ne permet pas de vous reconnaître (secteur et région, pas de ville si vous y êtes seuls).",
								"Pick a description that does not give you away (sector and region; no city if you are the only one there).",
							)}
						</p>
					</div>
				) : null}
				<div className="rounded-lg bg-muted/50 p-4 text-sm">
					<p className="mb-2 font-medium">{tl("Texte de l’accord", "Consent Wording")}</p>
					<p className="text-muted-foreground">{consentText(naming, brandName, label.trim() || null, locale())}</p>
				</div>
				<div className="flex items-start gap-2">
					<Checkbox id="case-study-agree" checked={agreed} onCheckedChange={(value) => setAgreed(value === true)} />
					<Label htmlFor="case-study-agree" className="text-sm font-normal leading-snug">
						{tl(
							"J’ai lu ce texte et je l’accepte au nom de la marque.",
							"I have read this wording and accept it on the brand’s behalf.",
						)}
					</Label>
				</div>
				<div className="flex flex-wrap gap-2">
					<Button onClick={grant} disabled={busy || !agreed || !labelValid}>
						{active ? tl("Mettre à Jour Mon Accord", "Update My Consent") : tl("Donner Mon Accord", "Give My Consent")}
					</Button>
					{active ? (
						<Button variant="outline" onClick={withdraw} disabled={busy}>
							{tl("Retirer Mon Accord", "Withdraw My Consent")}
						</Button>
					) : null}
				</div>
				{active ? (
					<p className="text-xs text-muted-foreground">
						{tl(
							"Changer vos conditions retire l’étude publiée jusqu’à ce qu’une nouvelle version soit relue.",
							"Changing your terms takes the published study down until a new version is reviewed.",
						)}
					</p>
				) : null}
				<p
					role="status"
					className={message?.ok === false ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
				>
					{message?.text ?? ""}
				</p>
			</CardContent>
		</Card>
	);
}

function StudyCard({ study }: { study: StudyInfo }) {
	const current = locale();
	return (
		<Card>
			<CardHeader>
				<CardTitle>{study.data.headline[current]}</CardTitle>
				<CardDescription>
					{statusLabel(study.status)} ·{" "}
					{tl(`préparée le ${dateLabel(study.generatedAt)}`, `prepared on ${dateLabel(study.generatedAt)}`)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-6">
				<CaseStudyPeriods data={study.data} locale={current} />
				<CaseStudyView data={study.data} locale={current} />
				<a className={buttonVariants({ variant: "outline" })} href={`/api/case-studies/${study.id}?lang=${current}`}>
					{tl("Télécharger le PDF", "Download PDF")}
				</a>
			</CardContent>
		</Card>
	);
}
