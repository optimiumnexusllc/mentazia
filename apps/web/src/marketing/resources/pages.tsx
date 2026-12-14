import { IconArrowRight, IconClock, IconInfoCircle, IconRss } from "@tabler/icons-react";
import { getLocale, type Locale } from "@workspace/i18n";
import { safeHref } from "@workspace/lib/content/markdown";
import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import { type ReactNode, useId } from "react";
import { Breadcrumbs, l, MarketingShell } from "../layout";
import { PAGES, resourcePath } from "../paths";
import {
	ARTICLES,
	type Article,
	articleByKey,
	readingMinutes,
	SOURCES_CHECKED,
	THEMES,
	type ThemeKey,
} from "./articles";
import { authorName, RESOURCES_INTRO, RESOURCES_TITLE, RSS_PATH } from "./heads";
import type { Block, Inline } from "./markdown";

const ALL = "all";
type ThemeFilter = ThemeKey | typeof ALL;
// Object.keys widens to string[]; THEMES is a const object, so its keys are exactly ThemeKey.
const THEME_KEYS = Object.keys(THEMES) as ThemeKey[];
const EXTERNAL = "https://";
const PROSE = "text-[1.0625rem] leading-relaxed text-foreground/90";

const home = () => ({ name: l({ fr: "Accueil", en: "Home" }), href: l(PAGES.home) });
const resourcesCrumb = () => ({ name: l({ fr: "Ressources", en: "Resources" }), href: l(PAGES.resources) });

function formatDate(iso: string, locale: Locale): string {
	return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", { dateStyle: "long", timeZone: "UTC" }).format(
		new Date(iso),
	);
}

function Inlines({ parts }: { parts: readonly Inline[] }) {
	return (
		<>
			{parts.map((part, index) => {
				const key = `${index}-${part.text}`;
				if (part.kind === "strong") return <strong key={key}>{part.text}</strong>;
				if (part.kind === "text") return <span key={key}>{part.text}</span>;
				const external = part.href.startsWith(EXTERNAL);
				return (
					<a
						key={key}
						href={part.href}
						className="font-medium text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary"
						{...(external ? { rel: "noopener" } : {})}
					>
						{part.text}
					</a>
				);
			})}
		</>
	);
}

function TableBlock({ block }: { block: Extract<Block, { type: "table" }> }) {
	const captionId = useId();
	return (
		<section aria-labelledby={captionId} className="overflow-x-auto rounded-xl border">
			<table className="w-full min-w-[32rem] border-collapse text-left text-sm">
				<caption id={captionId} className="border-b bg-muted/40 px-4 py-2 text-left font-semibold">
					{block.caption}
				</caption>
				<thead>
					<tr className="border-b bg-muted/20">
						{block.head.map((cell, index) => (
							<th key={`h${index}-${cell.length}`} scope="col" className="px-4 py-2 font-semibold">
								<Inlines parts={cell} />
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{block.rows.map((row, rowIndex) => (
						<tr key={`r${rowIndex}-${row.length}`} className="border-b last:border-0 align-top">
							{row.map((cell, cellIndex) =>
								cellIndex === 0 ? (
									<th key={`c${cellIndex}`} scope="row" className="px-4 py-2 font-medium">
										<Inlines parts={cell} />
									</th>
								) : (
									<td key={`c${cellIndex}`} className="px-4 py-2">
										<Inlines parts={cell} />
									</td>
								),
							)}
						</tr>
					))}
				</tbody>
			</table>
		</section>
	);
}

type BlockRenderers = { readonly [K in Block["type"]]: (block: Extract<Block, { type: K }>) => ReactNode };

const RENDER: BlockRenderers = {
	p: (block) => (
		<p className={PROSE}>
			<Inlines parts={block.inline} />
		</p>
	),
	h3: (block) => (
		<h3 id={block.id} className="scroll-mt-24 pt-2 text-xl font-semibold">
			{block.text}
		</h3>
	),
	ul: (block) => (
		<ul className={cn("list-disc space-y-2 pl-6 marker:text-primary", PROSE)}>
			{block.items.map((item, index) => (
				<li key={`${index}-${item.length}`}>
					<Inlines parts={item} />
				</li>
			))}
		</ul>
	),
	ol: (block) => (
		<ol className={cn("list-decimal space-y-2 pl-6 marker:font-semibold marker:text-primary", PROSE)}>
			{block.items.map((item, index) => (
				<li key={`${index}-${item.length}`}>
					<Inlines parts={item} />
				</li>
			))}
		</ol>
	),
	note: (block) => (
		<aside className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-[0.975rem] leading-relaxed text-amber-950">
			<IconInfoCircle aria-hidden className="mt-0.5 size-5 shrink-0" />
			<p>
				<Inlines parts={block.inline} />
			</p>
		</aside>
	),
	code: (block) => (
		<pre className="overflow-x-auto rounded-xl bg-slate-950 p-4 text-sm leading-relaxed text-slate-100">
			<code>{block.text}</code>
		</pre>
	),
	table: (block) => <TableBlock block={block} />,
};

function BlockView({ block }: { block: Block }) {
	// RENDER is total over the block tags; TypeScript cannot correlate the looked-up renderer with this block's variant.
	return <>{(RENDER[block.type] as (b: Block) => ReactNode)(block)}</>;
}

function ThemeBadge({ theme }: { theme: ThemeKey }) {
	return (
		<span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-800">
			{l(THEMES[theme])}
		</span>
	);
}

function ArticleCard({
	article,
	headingLevel = "h2",
	filterable = false,
}: {
	article: Article;
	headingLevel?: "h2" | "h3";
	/** Carries its topic for the index's filter (site-script.js). */
	filterable?: boolean;
}) {
	const locale = getLocale();
	const Heading = headingLevel;
	return (
		<article
			className="flex flex-col rounded-2xl border p-6 transition hover:border-primary/40"
			data-filter-item={filterable ? article.theme : undefined}
		>
			<div className="flex flex-wrap items-center gap-2">
				<ThemeBadge theme={article.theme} />
				{article.pillar && (
					<span className="text-xs font-medium text-muted-foreground">
						{l({ fr: "Guide de référence", en: "Cornerstone guide" })}
					</span>
				)}
			</div>
			<Heading className="mt-3 text-lg font-semibold leading-snug">
				<a href={resourcePath(article.slug)[locale]} className="hover:text-primary">
					{article.body[locale].title}
				</a>
			</Heading>
			<p className="mt-2 flex-1 text-sm text-muted-foreground">{article.body[locale].description}</p>
			<p className="mt-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
				<IconClock aria-hidden className="size-3.5" />
				{l({
					fr: `${readingMinutes(article, locale)} min de lecture`,
					en: `${readingMinutes(article, locale)} min read`,
				})}
			</p>
		</article>
	);
}

const sortedArticles = (): Article[] => [...ARTICLES].sort((a, b) => Number(b.pillar) - Number(a.pillar));

export function ResourcesIndexPage() {
	const shown = sortedArticles();
	const options: { key: ThemeFilter; label: string }[] = [
		{ key: ALL, label: l({ fr: "Tous les thèmes", en: "All Topics" }) },
		...THEME_KEYS.map((key) => ({ key, label: l(THEMES[key]) })),
	];
	return (
		<MarketingShell alternate={PAGES.resources}>
			<section className="bg-gradient-to-b from-indigo-50/70 to-background">
				<div className="mx-auto max-w-6xl px-6 pt-10 pb-10">
					<Breadcrumbs items={[home(), { name: l({ fr: "Ressources", en: "Resources" }) }]} />
					<h1 className="mt-6 max-w-3xl text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">
						{l(RESOURCES_TITLE)}
					</h1>
					<p className="mt-5 max-w-3xl text-pretty text-lg text-muted-foreground">{l(RESOURCES_INTRO)}</p>
					<p className="mt-4 text-sm text-muted-foreground">
						{l({ fr: "Pour commencer, lisez le ", en: "New to the topic? Start with the " })}
						<a
							href={l(PAGES.guide)}
							className="font-medium text-primary underline underline-offset-2 hover:no-underline"
						>
							{l({ fr: "guide complet du GEO", en: "complete GEO guide" })}
						</a>
						{l({ fr: " et le ", en: " and the " })}
						<a
							href={l(PAGES.glossary)}
							className="font-medium text-primary underline underline-offset-2 hover:no-underline"
						>
							{l({ fr: "glossaire", en: "glossary" })}
						</a>
						.
					</p>
				</div>
			</section>
			<div className="mx-auto max-w-6xl px-6 pb-12" data-filter-root>
				<fieldset className="flex flex-wrap items-center gap-2">
					<legend className="sr-only">{l({ fr: "Filtrer par thème", en: "Filter by topic" })}</legend>
					{options.map((option) => (
						<button
							key={option.key}
							type="button"
							aria-pressed={option.key === ALL}
							data-filter-pick={option.key === ALL ? "*" : option.key}
							className="min-h-9 rounded-full border px-4 text-sm transition hover:border-primary/40 hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
						>
							{option.label}
						</button>
					))}
				</fieldset>
				<p
					role="status"
					className="mt-4 text-sm text-muted-foreground"
					data-filter-count
					data-one="{n} article"
					data-many="{n} articles"
				>
					{`${shown.length} article${shown.length > 1 ? "s" : ""}`}
				</p>
				<div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
					{shown.map((article) => (
						<ArticleCard key={article.key} article={article} filterable />
					))}
				</div>
				<p className="mt-10 inline-flex items-center gap-2 text-sm text-muted-foreground">
					<IconRss aria-hidden className="size-4" />
					<a href={l(RSS_PATH)} className="hover:text-foreground hover:underline">
						{l({ fr: "S’abonner au flux RSS des ressources", en: "Subscribe to the resources RSS feed" })}
					</a>
				</p>
			</div>
			<AuditCta />
		</MarketingShell>
	);
}

function AuditCta() {
	return (
		<section className="mx-auto max-w-6xl px-6 pb-16">
			<div className="rounded-3xl bg-gradient-to-br from-indigo-700 to-indigo-950 px-8 py-12 text-center text-white">
				<h2 className="text-balance text-3xl font-bold">
					{l({ fr: "Les IA peuvent-elles lire votre site ?", en: "Can AI read your site?" })}
				</h2>
				<p className="mx-auto mt-3 max-w-2xl text-pretty text-indigo-100">
					{l({
						fr: "L’audit GEO gratuit vérifie en une minute l’accès des robots IA, le contenu lisible sans JavaScript, le sitemap et les données structurées, avec les corrections à appliquer.",
						en: "The free GEO audit checks AI crawler access, JavaScript-free content, your sitemap and structured data in a minute, with the fixes to apply.",
					})}
				</p>
				<div className="mt-8 flex flex-wrap justify-center gap-3">
					<a
						href={l(PAGES.audit)}
						className={cn(buttonVariants({ size: "lg" }), "bg-amber-400 text-indigo-950 hover:bg-amber-300")}
					>
						{l({ fr: "Lancer l’audit gratuit", en: "Run the Free Audit" })}
						<IconArrowRight aria-hidden className="size-4" />
					</a>
					<a
						href={l(PAGES.aiCheck)}
						className={cn(
							buttonVariants({ size: "lg", variant: "outline" }),
							"border-white/40 bg-transparent text-white hover:bg-white/10",
						)}
					>
						{l({ fr: "Tester ma marque dans les IA", en: "Check My Brand in AI" })}
					</a>
				</div>
			</div>
		</section>
	);
}

function TableOfContents({ article, variant }: { article: Article; variant: "inline" | "sidebar" }) {
	const locale = getLocale();
	const label = l({ fr: "Sommaire", en: "Contents" });
	const links = [
		...article.body[locale].sections.map((section) => ({ id: section.id, title: section.title })),
		{ id: "sources", title: l({ fr: "Sources", en: "Sources" }) },
	];
	const list = (
		<ol className="space-y-2 text-sm">
			{links.map((link) => (
				<li key={link.id}>
					<a href={`#${link.id}`} className="block text-muted-foreground hover:text-foreground">
						{link.title}
					</a>
				</li>
			))}
		</ol>
	);
	if (variant === "sidebar") {
		return (
			<nav aria-label={label} className="sticky top-24 max-h-[calc(100vh-8rem)] overflow-y-auto">
				<p className="mb-3 text-sm font-semibold">{label}</p>
				{list}
			</nav>
		);
	}
	return (
		<details className="rounded-xl border p-4">
			<summary className="cursor-pointer text-sm font-semibold">{label}</summary>
			<nav aria-label={label} className="mt-3">
				{list}
			</nav>
		</details>
	);
}

function SourceLink({ url, title }: { url: string; title: string }) {
	const href = safeHref(url);
	if (!href) return <span className="text-foreground">{title}</span>;
	return (
		<a href={href} rel="noopener" className="text-foreground underline underline-offset-2">
			{title}
		</a>
	);
}

function SourcesList({ article }: { article: Article }) {
	const locale = getLocale();
	return (
		<section id="sources" className="scroll-mt-24 space-y-4 border-t pt-8">
			<h2 className="text-2xl font-bold">{l({ fr: "Sources", en: "Sources" })}</h2>
			<ol className="list-decimal space-y-2 pl-6 text-sm text-muted-foreground">
				{article.sources.map((source) => (
					<li key={source.url}>
						{source.publisher}, <SourceLink url={source.url} title={source.title} />
						{source.date && (
							<>
								{" "}
								(<time dateTime={source.date}>{formatDate(source.date, locale)}</time>)
							</>
						)}
					</li>
				))}
			</ol>
			<p className="text-xs text-muted-foreground">
				{l({ fr: "Liens vérifiés le", en: "Links checked on" })}{" "}
				<time dateTime={SOURCES_CHECKED}>{formatDate(SOURCES_CHECKED, locale)}</time>.{" "}
				{l({
					fr: "Les chiffres cités sont ceux publiés par chaque source ; nous les reformulons et en précisons les limites.",
					en: "Figures are those published by each source; we paraphrase them and state their limits.",
				})}
			</p>
		</section>
	);
}

function ArticleHeader({ article }: { article: Article }) {
	const locale = getLocale();
	const body = article.body[locale];
	return (
		<header className="bg-gradient-to-b from-indigo-50/70 to-background">
			<div className="mx-auto max-w-6xl px-6 pt-10 pb-8">
				<Breadcrumbs items={[home(), resourcesCrumb(), { name: body.title }]} />
				<div className="mt-6 max-w-3xl">
					<ThemeBadge theme={article.theme} />
					<h1 className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-4xl">{body.title}</h1>
					<p className="mt-4 text-pretty text-lg text-muted-foreground">{body.description}</p>
					<p className="mt-5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
						<span>
							{l({ fr: "Par", en: "By" })}{" "}
							<a href={l(PAGES.about)} className="underline underline-offset-2">
								{authorName(locale)}
							</a>
						</span>
						<span>
							{l({ fr: "Publié le", en: "Published" })}{" "}
							<time dateTime={article.published}>{formatDate(article.published, locale)}</time>
						</span>
						<span>
							{l({ fr: "Mis à jour le", en: "Updated" })}{" "}
							<time dateTime={article.updated}>{formatDate(article.updated, locale)}</time>
						</span>
						<span className="inline-flex items-center gap-1">
							<IconClock aria-hidden className="size-4" />
							{l({
								fr: `${readingMinutes(article, locale)} min de lecture`,
								en: `${readingMinutes(article, locale)} min read`,
							})}
						</span>
					</p>
				</div>
			</div>
		</header>
	);
}

function Summary({ article }: { article: Article }) {
	const body = article.body[getLocale()];
	if (!body.summary.length) return null;
	return (
		<section aria-labelledby="en-bref" className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-6">
			<h2 id="en-bref" className="text-lg font-bold">
				{l({ fr: "En bref", en: "Key Takeaways" })}
			</h2>
			<ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed marker:text-primary">
				{body.summary.map((item, index) => (
					<li key={`${index}-${item.length}`}>
						<Inlines parts={item} />
					</li>
				))}
			</ul>
		</section>
	);
}

function FaqSection({ article, id, title }: { article: Article; id: string; title: string }) {
	const faq = article.body[getLocale()].faq;
	return (
		<section id={id} className="scroll-mt-24 space-y-4">
			<h2 className="text-2xl font-bold">{title}</h2>
			<div className="divide-y rounded-2xl border">
				{faq.map((item) => (
					<details key={item.q} className="group p-5">
						<summary className="flex cursor-pointer list-none items-center justify-between gap-4 marker:hidden">
							<h3 className="text-base font-medium">{item.q}</h3>
							<span aria-hidden className="text-muted-foreground transition group-open:rotate-45">
								+
							</span>
						</summary>
						<p className="mt-3 text-muted-foreground">{item.a}</p>
					</details>
				))}
			</div>
		</section>
	);
}

function RelatedArticles({ article }: { article: Article }) {
	const related = article.related.map(articleByKey).filter((item): item is Article => Boolean(item));
	if (!related.length) return null;
	return (
		<section className="mx-auto max-w-6xl px-6 pb-12">
			<h2 className="text-2xl font-bold">{l({ fr: "À lire ensuite", en: "Read Next" })}</h2>
			<div className="mt-5 grid gap-5 md:grid-cols-3">
				{related.map((item) => (
					<ArticleCard key={item.key} article={item} headingLevel="h3" />
				))}
			</div>
		</section>
	);
}

export function ArticlePage({ article }: { article: Article }) {
	const locale = getLocale();
	const body = article.body[locale];
	return (
		<MarketingShell alternate={resourcePath(article.slug)}>
			<ArticleHeader article={article} />
			<div className="mx-auto grid max-w-6xl gap-10 px-6 pb-12 lg:grid-cols-[minmax(0,1fr)_240px]">
				<article className="min-w-0 max-w-[68ch] space-y-10 lg:order-1">
					<Summary article={article} />
					<div className="lg:hidden">
						<TableOfContents article={article} variant="inline" />
					</div>
					{body.intro.map((block, index) => (
						<BlockView key={`intro-${index}-${block.type}`} block={block} />
					))}
					{body.sections.map((section) =>
						section.id === "faq" ? (
							<FaqSection key={section.id} article={article} id={section.id} title={section.title} />
						) : (
							<section key={section.id} id={section.id} className="scroll-mt-24 space-y-5">
								<h2 className="text-2xl font-bold tracking-tight">{section.title}</h2>
								{section.blocks.map((block, index) => (
									<BlockView key={`${section.id}-${index}-${block.type}`} block={block} />
								))}
							</section>
						),
					)}
					<SourcesList article={article} />
				</article>
				<aside className="hidden lg:order-2 lg:block">
					<TableOfContents article={article} variant="sidebar" />
				</aside>
			</div>
			<RelatedArticles article={article} />
			<AuditCta />
		</MarketingShell>
	);
}

/** Further reading for the /geo guide: the cornerstone articles, then a link to the whole section. */
export function GuideFurtherReading() {
	const pillars = ARTICLES.filter((article) => article.pillar);
	return (
		<section id="ressources" className="scroll-mt-24 space-y-4">
			<h2 className="text-2xl font-bold">{l({ fr: "Pour aller plus loin", en: "Go Further" })}</h2>
			<div className="grid gap-4 sm:grid-cols-2">
				{pillars.map((article) => (
					<ArticleCard key={article.key} article={article} headingLevel="h3" />
				))}
			</div>
			<p>
				<a
					href={l(PAGES.resources)}
					className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2 hover:no-underline"
				>
					{l({ fr: "Toutes les ressources GEO", en: "All GEO resources" })}
					<IconArrowRight aria-hidden className="size-4" />
				</a>
			</p>
		</section>
	);
}
