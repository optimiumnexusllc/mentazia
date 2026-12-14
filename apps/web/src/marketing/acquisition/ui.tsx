import { IconArrowRight, IconCheck, IconExternalLink } from "@tabler/icons-react";
import { getLocale } from "@workspace/i18n";
import type { ReactNode } from "react";
import { Breadcrumbs, l } from "../layout";
import { type Localized, PAGES } from "../paths";
import type { Source } from "./competitors";
import { SECTION_NAMES } from "./heads";

export function formatDate(iso: string): string {
	return new Intl.DateTimeFormat(getLocale() === "fr" ? "fr-FR" : "en-US", {
		dateStyle: "long",
		timeZone: "UTC",
	}).format(new Date(iso));
}

export function formatNumber(value: number, digits = 1): string {
	return new Intl.NumberFormat(getLocale() === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: digits }).format(
		value,
	);
}

export function sectionCrumbs(section: keyof typeof SECTION_NAMES, leaf?: string) {
	const home = { name: l({ fr: "Accueil", en: "Home" }), href: l(PAGES.home) };
	if (!leaf) return [home, { name: l(SECTION_NAMES[section]) }];
	return [home, { name: l(SECTION_NAMES[section]), href: l(PAGES[section]) }, { name: leaf }];
}

export function Hero({
	title,
	text,
	crumbs,
	children,
}: {
	title: string;
	text: string;
	crumbs: Array<{ name: string; href?: string }>;
	children?: ReactNode;
}) {
	return (
		<section className="bg-gradient-to-b from-indigo-50/70 to-background">
			<div className="mx-auto max-w-4xl px-6 pt-10 pb-12">
				<Breadcrumbs items={crumbs} />
				<h1 className="mt-6 text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">{title}</h1>
				<p className="mt-5 max-w-3xl text-pretty text-lg text-muted-foreground">{text}</p>
				{children}
			</div>
		</section>
	);
}

export function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
	return (
		<section id={id} className="scroll-mt-24 space-y-4">
			<h2 className="text-2xl font-bold">{title}</h2>
			{children}
		</section>
	);
}

export function CheckList({ items }: { items: Localized[] }) {
	return (
		<ul className="space-y-3">
			{items.map((item) => (
				<li key={item.fr} className="flex gap-3 text-lg">
					<IconCheck aria-hidden className="mt-1 size-5 shrink-0 text-primary" />
					<span>{l(item)}</span>
				</li>
			))}
		</ul>
	);
}

/** A link to another site, announced as such. */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
	return (
		<a
			href={href}
			target="_blank"
			rel="noopener noreferrer"
			className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
		>
			{children}
			<IconExternalLink aria-hidden className="size-3.5 shrink-0" />
			<span className="sr-only">{l({ fr: "(nouvel onglet)", en: "(opens in a new tab)" })}</span>
		</a>
	);
}

export function SourceList({ sources, verifiedOn }: { sources: Source[]; verifiedOn?: string }) {
	const unique = [...new Map(sources.map((source) => [source.url, source])).values()];
	return (
		<Section id="sources" title={l({ fr: "Sources", en: "Sources" })}>
			{verifiedOn && (
				<p className="text-muted-foreground">
					{l({
						fr: "Dernière revue de ce comparatif le",
						en: "Comparison last reviewed on",
					})}{" "}
					<time dateTime={verifiedOn}>{formatDate(verifiedOn)}</time>
					{l({
						fr: ". Chaque fait sur un autre outil vient de sa page officielle, dont la date de lecture est indiquée à côté du lien. Les offres changent vite : suivez les liens pour la version à jour.",
						en: ". Every fact about another tool comes from its official page; the day each page was read is shown next to its link. Plans change quickly: follow the links for the current version.",
					})}
				</p>
			)}
			<ul className="list-disc space-y-1 pl-6">
				{unique.map((source) => (
					<li key={source.url}>
						<ExternalLink href={source.url}>{source.label}</ExternalLink>
						{source.checkedOn && (
							<span className="text-muted-foreground">
								{l({ fr: " (consultée le ", en: " (read on " })}
								<time dateTime={source.checkedOn}>{formatDate(source.checkedOn)}</time>)
							</span>
						)}
					</li>
				))}
			</ul>
		</Section>
	);
}

export function PillLinks({ links }: { links: Array<{ href: string; label: string }> }) {
	return (
		<div className="flex flex-wrap gap-2">
			{links.map((link) => (
				<a key={link.href} href={link.href} className="rounded-full border px-3 py-1 text-sm hover:border-primary/40">
					{link.label}
				</a>
			))}
		</div>
	);
}

export function CardLink({ href, title, text, cta }: { href: string; title: string; text: string; cta: string }) {
	return (
		<a href={href} className="flex flex-col rounded-2xl border p-6 transition hover:border-primary/40">
			<h2 className="text-lg font-semibold">{title}</h2>
			<p className="mt-2 flex-1 text-sm text-muted-foreground">{text}</p>
			<p className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary">
				{cta}
				<IconArrowRight aria-hidden className="size-4" />
			</p>
		</a>
	);
}

export function Disclosure({ children }: { children: ReactNode }) {
	return (
		<aside
			aria-label={l({ fr: "À propos de ce comparatif", en: "About this comparison" })}
			className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
		>
			{children}
		</aside>
	);
}
