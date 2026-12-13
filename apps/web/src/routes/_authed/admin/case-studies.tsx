/**
 * /admin/case-studies — generate a brand's before/after study once it has consented, read it, then publish it
 * on the public site. Publishing is refused when the data is too thin or the consent changed.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { DEFAULT_WINDOW_DAYS, MAX_WINDOW_DAYS, MIN_WINDOW_DAYS } from "@workspace/lib/proof/case-study";
import { Badge } from "@workspace/ui/components/badge";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useState } from "react";
import { CaseStudyPeriods, CaseStudyView } from "@/components/proof/case-study-view";
import { pageHead } from "@/lib/route-head";
import {
	type AdminCaseStudies,
	generateCaseStudyFn,
	listCaseStudiesAdminFn,
	publishCaseStudyFn,
} from "@/server/case-studies-fn";

export const Route = createFileRoute("/_authed/admin/case-studies")({
	staticData: { crumb: "Études de cas" },
	head: pageHead({
		title: "Études de cas",
		description: "Générer et publier les études de cas des marques qui l’ont accepté.",
	}),
	component: AdminCaseStudiesPage,
});

const QUERY_KEY = ["admin", "case-studies"];
const locale = () => (getLocale() === "en" ? "en" : "fr");

const REFUSALS: Record<string, () => string> = {
	"no-consent": () =>
		tl("La marque n’a pas (ou plus) donné son accord.", "The brand has not (or no longer) consented."),
	"no-actions": () =>
		tl(
			"Aucune action du Kit appliquée : indiquez la date de la première action.",
			"No Kit action applied: enter the date of the first action.",
		),
	"no-brand": () => tl("Marque introuvable.", "Brand not found."),
	"naming-changed": () =>
		tl(
			"Les conditions de l’accord ont changé : générez une nouvelle version.",
			"The consent terms changed: generate a new version.",
		),
	insufficient: () =>
		tl("Données insuffisantes : l’étude ne peut pas être publiée.", "Not enough data: the study cannot be published."),
	"not-found": () => tl("Étude introuvable.", "Study not found."),
	"identifying-text": () =>
		tl(
			"L’étude contient un nom ou un site que l’accord ne permet pas de montrer (marque anonyme ou concurrent) : vérifiez la description puis générez une nouvelle version.",
			"The study contains a name or site the consent does not allow (anonymous brand or competitor): check the description, then generate a new version.",
		),
};

function AdminCaseStudiesPage() {
	const { data, isPending, error } = useQuery({ queryKey: QUERY_KEY, queryFn: () => listCaseStudiesAdminFn() });
	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">{tl("Études de Cas", "Case Studies")}</h1>
				<p className="max-w-3xl text-muted-foreground">
					{tl(
						"Une étude ne se prépare que pour une marque qui l’a acceptée depuis sa page « Étude de cas ». Les chiffres sont ceux des relevés, figés à la génération ; si les données sont insuffisantes, l’étude le dit et ne peut pas être publiée.",
						"A study can only be prepared for a brand that accepted it from its “Case Study” page. Figures come from the readings, frozen at generation; when data is too thin the study says so and cannot be published.",
					)}
				</p>
			</div>
			{isPending ? (
				<Skeleton className="h-96 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<Body view={data} />
			)}
		</div>
	);
}

function Body({ view }: { view: AdminCaseStudies }) {
	const active = view.brands.filter((brand) => !brand.consent.withdrawnAt);
	return (
		<div className="space-y-6">
			<Card>
				<CardHeader>
					<CardTitle>{tl("Marques Ayant Donné Leur Accord", "Brands That Consented")}</CardTitle>
					<CardDescription>
						{active.length === 0
							? tl("Aucune pour l’instant.", "None yet.")
							: tl(`${active.length} marque(s).`, `${active.length} brand(s).`)}
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					{active.map((brand) => (
						<GenerateRow key={brand.brandId} brand={brand} />
					))}
				</CardContent>
			</Card>
			{view.studies.map((study) => (
				<StudyAdminCard key={study.id} study={study} />
			))}
		</div>
	);
}

function GenerateRow({ brand }: { brand: AdminCaseStudies["brands"][number] }) {
	const queryClient = useQueryClient();
	const [pivot, setPivot] = useState("");
	const [days, setDays] = useState(DEFAULT_WINDOW_DAYS);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const generate = async () => {
		setBusy(true);
		setMessage(null);
		try {
			const result = await generateCaseStudyFn({
				data: { brandId: brand.brandId, pivot: pivot || null, windowDays: days },
			});
			await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
			setMessage(
				result.ok
					? result.sufficient
						? tl(
								"Étude générée : relisez-la ci-dessous avant de la publier.",
								"Study generated: review it below before publishing.",
							)
						: tl(
								"Étude générée, mais les données sont insuffisantes pour la publier.",
								"Study generated, but data is too thin to publish it.",
							)
					: (REFUSALS[result.code]?.() ?? result.code),
			);
		} catch (err) {
			setMessage(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};
	const id = brand.brandId;
	return (
		<div className="flex flex-col gap-3 rounded-lg border p-4 lg:flex-row lg:items-end lg:justify-between">
			<div className="space-y-1">
				<p className="font-medium">{brand.brandName}</p>
				<p className="text-sm text-muted-foreground">
					{brand.consent.naming === "named"
						? tl("Publication sous son nom", "Published under its name")
						: tl(`Anonyme : « ${brand.consent.anonymizedLabel} »`, `Anonymous: “${brand.consent.anonymizedLabel}”`)}
				</p>
			</div>
			<div className="flex flex-wrap items-end gap-3">
				<div className="space-y-1">
					<Label htmlFor={`pivot-${id}`}>{tl("Première Action", "First Action")}</Label>
					<Input id={`pivot-${id}`} type="date" value={pivot} onChange={(event) => setPivot(event.target.value)} />
				</div>
				<div className="space-y-1">
					<Label htmlFor={`days-${id}`}>{tl("Jours par Période", "Days per Period")}</Label>
					<Input
						id={`days-${id}`}
						type="number"
						min={MIN_WINDOW_DAYS}
						max={MAX_WINDOW_DAYS}
						value={days}
						className="w-24"
						onChange={(event) =>
							setDays(
								Math.min(MAX_WINDOW_DAYS, Math.max(MIN_WINDOW_DAYS, Number(event.target.value) || DEFAULT_WINDOW_DAYS)),
							)
						}
					/>
				</div>
				<Button onClick={generate} disabled={busy}>
					{busy ? tl("Génération…", "Generating…") : tl("Générer l’Étude", "Generate Study")}
				</Button>
			</div>
			<p role="status" className="text-sm text-muted-foreground lg:basis-full">
				{message ??
					tl(
						"Sans date, la première action appliquée du Kit sert de repère.",
						"Without a date, the first applied Kit action is the marker.",
					)}
			</p>
		</div>
	);
}

function StudyAdminCard({ study }: { study: AdminCaseStudies["studies"][number] }) {
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const current = locale();
	const toggle = async (publish: boolean) => {
		setMessage(null);
		const result = await publishCaseStudyFn({ data: { id: study.id, publish } });
		await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
		if (!result.ok) setMessage(REFUSALS[result.code]?.() ?? result.code);
	};
	const publicPath = current === "en" ? `/en/case-studies/${study.slug}` : `/etudes-de-cas/${study.slug}`;
	return (
		<Card>
			<CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="space-y-1.5">
					<CardTitle>{study.data.headline[current]}</CardTitle>
					<CardDescription>
						{study.brandName} · {new Date(study.generatedAt).toLocaleString(current === "en" ? "en-GB" : "fr-FR")}
					</CardDescription>
				</div>
				<Badge variant={study.status === "published" ? "default" : "outline"}>
					{study.status === "published"
						? tl("Publiée", "Published")
						: study.status === "unpublished"
							? tl("Retirée", "Unpublished")
							: tl("Brouillon", "Draft")}
				</Badge>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
						{open ? tl("Masquer l’Aperçu", "Hide Preview") : tl("Voir l’Aperçu", "Show Preview")}
					</Button>
					<a className={buttonVariants({ variant: "outline" })} href={`/api/case-studies/${study.id}?lang=${current}`}>
						{tl("Télécharger le PDF", "Download PDF")}
					</a>
					{study.status === "published" ? (
						<>
							<a className={buttonVariants({ variant: "outline" })} href={publicPath} target="_blank" rel="noreferrer">
								{tl("Ouvrir la Page Publique", "Open Public Page")}
							</a>
							<Button variant="outline" onClick={() => toggle(false)}>
								{tl("Retirer du Site", "Take Off the Site")}
							</Button>
						</>
					) : (
						<Button onClick={() => toggle(true)} disabled={!study.data.sufficient}>
							{tl("Publier", "Publish")}
						</Button>
					)}
				</div>
				{message ? (
					<p role="status" className="text-sm text-destructive">
						{message}
					</p>
				) : null}
				{open ? (
					<div className="space-y-6 rounded-lg border p-5">
						<CaseStudyPeriods data={study.data} locale={current} />
						<CaseStudyView data={study.data} locale={current} />
					</div>
				) : null}
			</CardContent>
		</Card>
	);
}
