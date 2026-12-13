/**
 * The client report: a branded PDF of the brand's AI visibility, built on demand
 * from the same figures as the dashboard, the site audit and the org's white-label
 * identity. Agencies send it to their customers; brands share it internally.
 */

import { IconDownload, IconExternalLink, IconPalette, IconShare } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { getLocale, type Locale, tl } from "@workspace/i18n";
import { buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { useState } from "react";
import { ChoiceGroup } from "@/components/choice-group";
import { PageHeader } from "@/components/page-header";
import { useBrandId } from "@/hooks/use-brand-id";
import { useOrganization } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { getReportPreviewFn } from "@/server/agency-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/client-report")({
	staticData: { crumb: "Rapport client" },
	head: pageHead({ description: "Un rapport PDF prêt à envoyer, à vos couleurs." }),
	component: ClientReportPage,
});

const PERIODS = [7, 30, 90] as const;

function formatPct(value: number | null): string {
	if (value === null) return "—";
	return getLocale() === "fr" ? `${Math.round(value * 100)} %` : `${Math.round(value * 100)}%`;
}

function ClientReportPage() {
	const brandId = useBrandId();
	const organization = useOrganization();
	const { brand: brandSegment } = Route.useParams();
	const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
	const [lang, setLang] = useState<Locale>(getLocale());
	const preview = useQuery({
		queryKey: ["client-report-preview", brandId, days],
		queryFn: () => getReportPreviewFn({ data: { brandId, days } }),
		staleTime: 5 * 60_000,
		refetchOnWindowFocus: false,
	});

	const href = `/api/client-report/${encodeURIComponent(brandId)}?days=${days}&lang=${lang}`;
	const data = preview.data;

	return (
		<PageHeader
			title="Rapport client"
			subtitle="Un rapport PDF prêt à envoyer, à vos couleurs."
			infoContent={tl(
				"Le rapport réunit le score GEO, la visibilité par moteur IA, la part de voix, les sources citées, les opportunités, l’audit technique et un plan d’action priorisé.",
				"The report brings together the GEO score, visibility per AI engine, share of voice, cited sources, opportunities, the technical audit and a prioritized action plan.",
			)}
		>
			<div className="grid gap-6 lg:grid-cols-[1fr_320px]">
				<Card>
					<CardHeader>
						<CardTitle>Générer le rapport</CardTitle>
						<CardDescription>
							Score GEO, visibilité par moteur, concurrents, sources citées, opportunités, audit technique et plan
							d’action : 4 pages claires que votre client comprend sans explication.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-5">
						<div className="flex flex-wrap items-center gap-6">
							<div className="space-y-1.5">
								<p className="text-sm font-medium">Période</p>
								<ChoiceGroup
									value={days}
									onChange={setDays}
									options={PERIODS.map((value) => ({ value, label: tl(`${value} jours`, `${value} days`) }))}
								/>
							</div>
							<div className="space-y-1.5">
								<p className="text-sm font-medium">Langue du rapport</p>
								<ChoiceGroup
									value={lang}
									onChange={setLang}
									options={[
										{ value: "fr", label: "Français" },
										{ value: "en", label: "English" },
									]}
								/>
							</div>
						</div>
						<div className="flex flex-wrap gap-3">
							<a href={href} className={buttonVariants()} download>
								<IconDownload className="size-4" />
								Télécharger le PDF
							</a>
							<a
								href={`${href}&inline=1`}
								target="_blank"
								rel="noreferrer"
								className={buttonVariants({ variant: "outline" })}
							>
								<IconExternalLink className="size-4" />
								Aperçu
							</a>
						</div>
						<p className="text-xs text-muted-foreground">
							La génération prend quelques secondes : l’audit technique du site est relancé s’il date de plus de 10
							minutes.
						</p>
					</CardContent>
				</Card>

				<div className="space-y-6">
					<Card>
						<CardHeader>
							<CardTitle>En un coup d’œil</CardTitle>
						</CardHeader>
						<CardContent className="space-y-3">
							{preview.isLoading || !data ? (
								<Skeleton className="h-24 w-full" />
							) : (
								<dl className="grid grid-cols-2 gap-3 text-sm">
									<div>
										<dt className="text-muted-foreground">Score GEO</dt>
										<dd className="text-2xl font-bold">
											{data.geoScore ?? "—"}
											{data.geoGrade && <span className="ml-1 text-sm text-muted-foreground">{data.geoGrade}</span>}
										</dd>
									</div>
									<div>
										<dt className="text-muted-foreground">Visibilité</dt>
										<dd className="text-2xl font-bold">{formatPct(data.visibility)}</dd>
									</div>
									<div>
										<dt className="text-muted-foreground">Réponses analysées</dt>
										<dd className="font-semibold">{data.runs}</dd>
									</div>
									<div>
										<dt className="text-muted-foreground">Audit technique</dt>
										<dd className="font-semibold">{data.auditScore === null ? "—" : `${data.auditScore}/100`}</dd>
									</div>
								</dl>
							)}
						</CardContent>
					</Card>
					<Card>
						<CardHeader>
							<CardTitle>{tl("Envoi automatique et partage", "Scheduled Sending and Sharing")}</CardTitle>
							<CardDescription>
								{tl(
									"Envoyez ce rapport chaque mois à votre client et partagez son tableau de bord en ligne.",
									"Send this report to your client every month and share their live dashboard.",
								)}
							</CardDescription>
						</CardHeader>
						<CardContent>
							<Link
								to="/app/org/$org/brand/$brand/sharing"
								params={{ org: organization.slug, brand: brandSegment }}
								className={buttonVariants({ variant: "outline", size: "sm" })}
							>
								<IconShare className="size-4" />
								{tl("Partage et rapports", "Sharing and Reports")}
							</Link>
						</CardContent>
					</Card>
					<Card>
						<CardHeader>
							<CardTitle>À vos couleurs</CardTitle>
							<CardDescription>Logo, couleur et coordonnées de votre agence sur chaque page.</CardDescription>
						</CardHeader>
						<CardContent>
							<Link
								to="/app/org/$org/settings/white-label"
								params={{ org: organization.slug }}
								className={buttonVariants({ variant: "outline", size: "sm" })}
							>
								<IconPalette className="size-4" />
								Configurer la marque blanche
							</Link>
						</CardContent>
					</Card>
				</div>
			</div>
		</PageHeader>
	);
}
