/**
 * Where the embedded badge links: the brand's verified score, with what it is
 * made of, and an invitation for the visitor to test their own site. Every
 * badge on a customer's site is a link here, so it doubles as acquisition.
 */

import { IconArrowRight, IconRosetteDiscountCheck } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BRAND } from "@workspace/config/brand";
import { getLocale, tl } from "@workspace/i18n";
import { buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { z } from "zod";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Logo } from "@/components/logo";
import type { PublicBadge } from "@/server/badge";
import { getPublicBadgeFn } from "@/server/badge-fn";

export const Route = createFileRoute("/badge/$token")({
	validateSearch: z.object({ src: z.enum(["qr"]).optional().catch(undefined) }),
	loaderDeps: ({ search }) => ({ src: search.src }),
	loader: ({ params, deps }) => getPublicBadgeFn({ data: { token: params.token, source: deps.src } }),
	head: ({ loaderData, params }) => {
		const title = loaderData
			? tl(`Score GEO de ${loaderData.brandName} · Mentazia`, `${loaderData.brandName} GEO score · Mentazia`)
			: tl("Badge introuvable · Mentazia", "Badge not found · Mentazia");
		return {
			meta: [
				{ title },
				{
					name: "description",
					content: tl(
						"Score de visibilité dans les réponses des IA (ChatGPT, Gemini, Perplexity…), vérifié par Mentazia.",
						"Visibility score in AI answers (ChatGPT, Gemini, Perplexity…), verified by Mentazia.",
					),
				},
				...(loaderData ? [] : [{ name: "robots", content: "noindex" }]),
			],
			links: [{ rel: "canonical", href: `${BRAND.appUrl}/badge/${params.token}` }],
		};
	},
	component: BadgePage,
});

const GRADE_CLASSES: Record<string, string> = {
	A: "bg-emerald-700",
	B: "bg-green-700",
	C: "bg-amber-600",
	D: "bg-orange-600",
	E: "bg-red-700",
};

function hostOf(url: string): string {
	try {
		return new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "");
	} catch {
		return url;
	}
}

function visibilityText(pct: number | null): string {
	if (pct === null) return "—";
	return getLocale() === "fr" ? `${pct} %` : `${pct}%`;
}

function VerifiedScore({ badge }: { badge: PublicBadge }) {
	const updated = badge.computedAt
		? new Intl.DateTimeFormat(getLocale() === "en" ? "en-US" : "fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(
				new Date(badge.computedAt),
			)
		: null;
	const href = badge.website.startsWith("http") ? badge.website : `https://${badge.website}`;
	return (
		<Card>
			<CardContent className="space-y-6 py-8">
				<div className="flex items-center gap-2 text-sm font-medium text-emerald-700">
					<IconRosetteDiscountCheck className="size-5" />
					Score vérifié par Mentazia
				</div>
				<div className="flex flex-wrap items-center gap-6">
					<div className="flex items-baseline gap-3">
						<span className="text-6xl font-extrabold">{badge.score ?? "—"}</span>
						<span className="text-muted-foreground">/100</span>
						{badge.grade && (
							<span
								className={`rounded-md px-2.5 py-1 text-lg font-bold text-white ${GRADE_CLASSES[badge.grade] ?? "bg-muted"}`}
							>
								{badge.grade}
							</span>
						)}
					</div>
					<div>
						<h1 className="text-2xl font-bold">{badge.brandName}</h1>
						<a href={href} rel="noopener nofollow" className="text-sm text-muted-foreground hover:underline">
							{hostOf(badge.website)}
						</a>
					</div>
				</div>
				<dl className="grid gap-4 sm:grid-cols-2">
					<div className="rounded-lg border p-4">
						<dt className="text-sm text-muted-foreground">Visibilité dans les réponses IA (30 jours)</dt>
						<dd className="text-2xl font-bold">{visibilityText(badge.visibilityPct)}</dd>
					</div>
					<div className="rounded-lg border p-4">
						<dt className="text-sm text-muted-foreground">Lisibilité du site par les IA</dt>
						<dd className="text-2xl font-bold">{badge.auditScore === null ? "—" : `${badge.auditScore}/100`}</dd>
					</div>
				</dl>
				<p className="text-sm text-muted-foreground">
					Le score GEO combine la fréquence à laquelle ChatGPT, Gemini, Perplexity et les autres assistants citent la
					marque (60 %) et l’accessibilité technique du site pour les robots des IA (40 %).
					{updated && ` ${tl(`Mis à jour le ${updated}.`, `Updated on ${updated}.`)}`}
				</p>
			</CardContent>
		</Card>
	);
}

function BadgePage() {
	const badge = Route.useLoaderData();
	return (
		<div className="min-h-screen bg-muted/40">
			<header className="mx-auto flex max-w-3xl items-center justify-between px-6 py-5">
				<Link to="/audit">
					<Logo />
				</Link>
				<LanguageSwitcher />
			</header>
			<main className="mx-auto max-w-3xl space-y-6 px-6 pb-16">
				{badge ? (
					<VerifiedScore badge={badge} />
				) : (
					<Card>
						<CardContent className="space-y-3 py-10 text-center">
							<h1 className="text-2xl font-bold">Badge introuvable</h1>
							<p className="text-muted-foreground">Ce badge n’existe pas ou a été désactivé par la marque.</p>
						</CardContent>
					</Card>
				)}
				<Card className="border-primary/30 bg-primary/5">
					<CardContent className="flex flex-wrap items-center justify-between gap-4 py-6">
						<div>
							<p className="font-semibold">Et votre site, les IA le recommandent-elles ?</p>
							<p className="text-sm text-muted-foreground">
								Audit GEO gratuit en 30 secondes, avec les corrections à copier.
							</p>
						</div>
						<Link to="/audit" className={buttonVariants()}>
							Tester mon site
							<IconArrowRight className="size-4" />
						</Link>
					</CardContent>
				</Card>
			</main>
		</div>
	);
}
