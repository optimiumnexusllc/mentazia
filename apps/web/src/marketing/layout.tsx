import { IconArrowRight, IconMenu2 } from "@tabler/icons-react";
import { useRouter } from "@tanstack/react-router";
import { BRAND } from "@workspace/config/brand";
import { isElmoHosted, legalPagePath } from "@workspace/config/legal";
import type { ClientConfig } from "@workspace/config/types";
import { getLocale } from "@workspace/i18n";
import { buttonVariants } from "@workspace/ui/components/button";
import { openCookiePreferences } from "@workspace/ui/lib/cookie-consent";
import { cn } from "@workspace/ui/lib/utils";
import { type ReactNode, useEffect, useState } from "react";
import { Logo } from "@/components/logo";
import { INDUSTRIES } from "./content";
import { APP_URL, industryPath, type Localized, PAGES } from "./paths";

/** Picks the current language's text. */
export function l(text: Localized): string {
	return text[getLocale()];
}

/** Quotation marks for the current language. */
export function quote(text: string): string {
	return getLocale() === "fr" ? `« ${text} »` : `“${text}”`;
}

const NAV: Array<{ path: Localized; label: Localized }> = [
	{ path: PAGES.howItWorks, label: { fr: "Comment ça marche", en: "How it works" } },
	{ path: PAGES.features, label: { fr: "Fonctionnalités", en: "Features" } },
	{ path: PAGES.services, label: { fr: "Accompagnement", en: "Services" } },
	{ path: PAGES.pricing, label: { fr: "Tarifs", en: "Pricing" } },
	{ path: PAGES.guide, label: { fr: "Guide GEO", en: "GEO guide" } },
	{ path: PAGES.resources, label: { fr: "Ressources", en: "Resources" } },
];

/**
 * Switching language opens the same page's other-language URL, so each version keeps its own address;
 * site-script.js remembers the choice for the app.
 */
function LanguageLinks({ alternate, className }: { alternate: Localized; className?: string }) {
	const current = getLocale();
	return (
		<span className={cn("inline-flex items-center gap-1 text-xs text-muted-foreground", className)}>
			{(["fr", "en"] as const).map((locale, index) => (
				<span key={locale} className="inline-flex items-center gap-1">
					{index > 0 && <span aria-hidden>·</span>}
					<a
						href={alternate[locale]}
						hrefLang={locale}
						lang={locale}
						aria-current={locale === current ? "page" : undefined}
						className={cn(
							"rounded px-1 uppercase hover:text-foreground",
							locale === current && "font-semibold text-foreground",
						)}
					>
						{locale}
					</a>
				</span>
			))}
		</span>
	);
}

function SiteHeader({ alternate }: { alternate: Localized }) {
	return (
		<header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
			<div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
				<a
					href={l(PAGES.home)}
					aria-label={l({ fr: `${BRAND.name}, accueil`, en: `${BRAND.name}, home` })}
					className="shrink-0 rounded"
				>
					<Logo />
				</a>
				<nav
					aria-label={l({ fr: "Navigation principale", en: "Main navigation" })}
					className="hidden items-center gap-5 whitespace-nowrap text-sm lg:flex"
				>
					{NAV.map((item) => (
						<a key={item.path.fr} href={l(item.path)} className="text-muted-foreground hover:text-foreground">
							{l(item.label)}
						</a>
					))}
				</nav>
				<div className="flex items-center gap-2 sm:gap-3">
					<LanguageLinks alternate={alternate} className="hidden sm:inline-flex" />
					<a
						href={`${APP_URL}/auth/login`}
						className="hidden whitespace-nowrap text-sm text-muted-foreground hover:text-foreground sm:inline"
					>
						{l({ fr: "Se connecter", en: "Sign in" })}
					</a>
					<a href={l(PAGES.aiCheck)} className={buttonVariants({ size: "sm" })}>
						{l({ fr: "Test IA gratuit", en: "Free AI Check" })}
					</a>
					{/* Escape closes it and gives focus back to its toggle: site-script.js, so it works without React too. */}
					<details className="relative lg:hidden" data-menu>
						<summary
							className="flex size-10 cursor-pointer list-none items-center justify-center rounded-md"
							aria-label={l({ fr: "Menu de navigation", en: "Navigation menu" })}
						>
							<IconMenu2 className="size-5" aria-hidden />
						</summary>
						<nav
							aria-label={l({ fr: "Navigation principale (mobile)", en: "Main navigation (mobile)" })}
							className="absolute right-0 mt-2 w-56 rounded-lg border bg-background p-2 shadow-lg"
						>
							{NAV.map((item) => (
								<a key={item.path.fr} href={l(item.path)} className="block rounded px-3 py-2 text-sm hover:bg-muted">
									{l(item.label)}
								</a>
							))}
							<a href={`${APP_URL}/auth/login`} className="block rounded px-3 py-2 text-sm hover:bg-muted">
								{l({ fr: "Se connecter", en: "Sign in" })}
							</a>
							<div className="mt-1 border-t px-3 pt-2 pb-1">
								<LanguageLinks alternate={alternate} className="text-sm" />
							</div>
						</nav>
					</details>
				</div>
			</div>
		</header>
	);
}

function FooterColumn({
	title,
	links,
	children,
}: {
	title: string;
	links: Array<{ href: string; label: string }>;
	children?: ReactNode;
}) {
	return (
		<div className="space-y-3">
			<p className="text-sm font-semibold">{title}</p>
			<ul className="space-y-2 text-sm text-muted-foreground">
				{links.map((link) => (
					<li key={link.href}>
						<a href={link.href} className="hover:text-foreground">
							{link.label}
						</a>
					</li>
				))}
				{children}
			</ul>
		</div>
	);
}

/**
 * Reopens the consent banner, which only a page React runs has (the root's CookieConsentBanner):
 * hidden until hydration, so a page sent without React shows no button that would do nothing.
 */
function CookiePreferencesButton() {
	// Read from the root match without requiring a router, so the shell also renders on its own.
	const router = useRouter({ warn: false }) as { state?: { matches: Array<{ context?: unknown }> } } | null;
	const context = router?.state?.matches[0]?.context as { clientConfig?: ClientConfig } | undefined;
	const [hydrated, setHydrated] = useState(false);
	useEffect(() => setHydrated(true), []);
	if (!isElmoHosted(context?.clientConfig?.mode)) return null;
	return (
		<li>
			<button
				type="button"
				hidden={!hydrated}
				onClick={openCookiePreferences}
				className="cursor-pointer hover:text-foreground"
			>
				{l({ fr: "Préférences cookies", en: "Cookie Preferences" })}
			</button>
		</li>
	);
}

function SiteFooter() {
	const legal = (slug: string) => `${APP_URL}${legalPagePath(slug, getLocale())}`;
	return (
		<footer className="border-t bg-muted/30">
			<nav
				aria-label={l({ fr: "Pied de page", en: "Footer" })}
				className="mx-auto grid max-w-6xl gap-10 px-6 py-12 sm:grid-cols-2 lg:grid-cols-5"
			>
				<div className="space-y-3 lg:col-span-1">
					<Logo />
					<p className="text-sm text-muted-foreground">
						{l({ fr: "Soyez la marque que l’IA recommande.", en: "Be the brand AI recommends." })}
					</p>
				</div>
				<FooterColumn
					title={l({ fr: "Produit", en: "Product" })}
					links={[
						{ href: l(PAGES.howItWorks), label: l({ fr: "Comment ça marche", en: "How it works" }) },
						{ href: l(PAGES.features), label: l({ fr: "Fonctionnalités", en: "Features" }) },
						{ href: l(PAGES.services), label: l({ fr: "Accompagnement GEO", en: "GEO services" }) },
						{ href: l(PAGES.pricing), label: l({ fr: "Tarifs", en: "Pricing" }) },
						{ href: l(PAGES.aiCheck), label: l({ fr: "Test IA gratuit", en: "Free AI check" }) },
						{ href: l(PAGES.audit), label: l({ fr: "Audit GEO gratuit", en: "Free GEO audit" }) },
					]}
				/>
				<FooterColumn
					title={l({ fr: "Secteurs", en: "Industries" })}
					links={INDUSTRIES.slice(0, 5).map((industry) => ({
						href: l(industryPath(industry.slug)),
						label: l(industry.name),
					}))}
				/>
				<FooterColumn
					title={l({ fr: "Ressources", en: "Resources" })}
					links={[
						{ href: l(PAGES.guide), label: l({ fr: "Guide du GEO", en: "GEO guide" }) },
						{ href: l(PAGES.resources), label: l({ fr: "Articles et guides", en: "Articles and guides" }) },
						{ href: l(PAGES.glossary), label: l({ fr: "Glossaire", en: "Glossary" }) },
						{ href: l(PAGES.methodology), label: l({ fr: "Méthodologie", en: "Methodology" }) },
						{ href: l(PAGES.caseStudies), label: l({ fr: "Études de cas", en: "Case studies" }) },
						{ href: l(PAGES.barometer), label: l({ fr: "Baromètre IA", en: "AI barometer" }) },
						{ href: l(PAGES.industries), label: l({ fr: "Secteurs", en: "Industries" }) },
						{ href: l(PAGES.locations), label: l({ fr: "Villes", en: "Locations" }) },
						{ href: l(PAGES.countries), label: l({ fr: "Pays", en: "Countries" }) },
						{ href: l(PAGES.compare), label: l({ fr: "Comparatifs", en: "Comparisons" }) },
						{ href: l(PAGES.useCases), label: l({ fr: "Cas d’usage", en: "Use cases" }) },
						{ href: l(PAGES.press), label: l({ fr: "Presse", en: "Press" }) },
						{ href: l(PAGES.about), label: l({ fr: "À propos", en: "About" }) },
					]}
				/>
				<FooterColumn
					title={l({ fr: "Légal", en: "Legal" })}
					links={[
						{ href: legal("terms"), label: l({ fr: "Conditions d’utilisation", en: "Terms of service" }) },
						{ href: legal("privacy"), label: l({ fr: "Confidentialité", en: "Privacy" }) },
						{ href: legal("cookies"), label: "Cookies" },
						{ href: legal("legal-notice"), label: l({ fr: "Mentions légales", en: "Legal Notice" }) },
						{ href: `mailto:${BRAND.supportEmail}`, label: BRAND.supportEmail },
					]}
				>
					<CookiePreferencesButton />
				</FooterColumn>
			</nav>
			<p className="border-t py-5 text-center text-xs text-muted-foreground">
				© {new Date().getFullYear()} {BRAND.legalEntity} · Mentazia
			</p>
		</footer>
	);
}

export function MarketingShell({ alternate, children }: { alternate: Localized; children: ReactNode }) {
	return (
		<div className="marketing-site min-h-screen bg-background">
			<a
				href="#contenu"
				className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
			>
				{l({ fr: "Aller au contenu", en: "Skip to content" })}
			</a>
			<SiteHeader alternate={alternate} />
			<main id="contenu" tabIndex={-1} className="outline-none">
				{children}
			</main>
			<SiteFooter />
		</div>
	);
}

export function Breadcrumbs({ items }: { items: Array<{ name: string; href?: string }> }) {
	return (
		<nav aria-label={l({ fr: "Fil d’Ariane", en: "Breadcrumb" })} className="text-sm text-muted-foreground">
			<ol className="flex flex-wrap items-center gap-1.5">
				{items.map((item, index) => (
					<li key={item.name} className="flex items-center gap-1.5">
						{index > 0 && <span aria-hidden>/</span>}
						{item.href ? (
							<a href={item.href} className="hover:text-foreground">
								{item.name}
							</a>
						) : (
							<span aria-current="page" className="text-foreground">
								{item.name}
							</span>
						)}
					</li>
				))}
			</ol>
		</nav>
	);
}

export function CtaBand({ title, text }: { title: string; text: string }) {
	return (
		<section className="mx-auto max-w-6xl px-6 py-16">
			<div className="rounded-3xl bg-gradient-to-br from-indigo-700 to-indigo-950 px-8 py-12 text-center text-white">
				<h2 className="text-balance text-3xl font-bold">{title}</h2>
				<p className="mx-auto mt-3 max-w-2xl text-pretty text-indigo-100">{text}</p>
				<div className="mt-8 flex flex-wrap justify-center gap-3">
					<a
						href={l(PAGES.aiCheck)}
						className={cn(buttonVariants({ size: "lg" }), "bg-amber-400 text-indigo-950 hover:bg-amber-300")}
					>
						{l({ fr: "Tester ma marque gratuitement", en: "Check My Brand for Free" })}
						<IconArrowRight className="size-4" aria-hidden />
					</a>
					<a
						href={`${APP_URL}/auth/register`}
						className={cn(
							buttonVariants({ size: "lg", variant: "outline" }),
							"border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white",
						)}
					>
						{l({ fr: "Créer un compte gratuit", en: "Create a Free Account" })}
					</a>
				</div>
			</div>
		</section>
	);
}
