import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { BRAND } from "@workspace/config/brand";
import { LEGAL_DOCUMENTS, legalPagePath } from "@workspace/config/legal";
import { getLocale, LOCALE_LABELS, LOCALES, tl } from "@workspace/i18n";
import { Logo } from "@/components/logo";
import { LEGAL_CONTENT, legalDocument, legalPageHead, legalPageHeaders } from "@/lib/legal-content";
import { getLegalOperatorFn } from "@/server/legal-fn";

export const Route = createFileRoute("/legal/$slug")({
	beforeLoad: ({ params }) => {
		if (!LEGAL_CONTENT[params.slug]) throw notFound();
	},
	loader: () => getLegalOperatorFn(),
	head: ({ params }) => legalPageHead(params.slug, getLocale()),
	headers: () => legalPageHeaders(getLocale()),
	component: LegalPage,
});

function LegalPage() {
	const { slug } = Route.useParams();
	const operator = Route.useLoaderData();
	const doc = legalDocument(slug, operator);
	if (!doc) return null;
	const locale = getLocale();
	const updated = new Date(doc.updated).toLocaleDateString(locale === "en" ? "en-US" : "fr-FR", { dateStyle: "long" });

	return (
		<div className="min-h-screen bg-background">
			<header className="mx-auto flex max-w-3xl items-center justify-between px-6 py-5">
				<Link to="/" aria-label="Mentazia">
					<Logo />
				</Link>
				<nav aria-label={tl("Langue", "Language")} className="flex items-center gap-1 text-xs text-muted-foreground">
					{LOCALES.map((other, index) => (
						<span key={other} className="inline-flex items-center gap-1">
							{index > 0 && <span aria-hidden>·</span>}
							<a
								href={legalPagePath(slug, other)}
								hrefLang={other}
								lang={other}
								title={LOCALE_LABELS[other]}
								aria-current={other === locale ? "page" : undefined}
								className={
									other === locale
										? "px-1 font-semibold uppercase text-foreground"
										: "px-1 uppercase hover:text-foreground"
								}
							>
								{other}
							</a>
						</span>
					))}
				</nav>
			</header>
			<main className="mx-auto max-w-3xl px-6 pb-16">
				<h1 className="text-3xl font-bold tracking-tight">{doc.title[locale]}</h1>
				<p className="mt-2 text-sm text-muted-foreground">
					{tl("Dernière mise à jour :", "Last updated:")} {updated}
				</p>
				<p className="mt-6 leading-relaxed">{doc.intro[locale]}</p>
				{doc.sections.map((section) => (
					<section key={section.heading.en} className="mt-8">
						<h2 className="text-lg font-semibold">{section.heading[locale]}</h2>
						{section.paragraphs[locale].map((paragraph) => (
							<p key={paragraph} className="mt-3 leading-relaxed text-muted-foreground">
								{paragraph}
							</p>
						))}
					</section>
				))}
				<nav className="mt-12 flex flex-wrap gap-x-5 gap-y-2 border-t pt-6 text-sm">
					{LEGAL_DOCUMENTS.map((item) => (
						<a
							key={item.slug}
							href={legalPagePath(item.slug, locale)}
							className={item.slug === slug ? "font-medium" : "text-muted-foreground hover:text-foreground"}
						>
							{LEGAL_CONTENT[item.slug]?.title[locale] ?? item.title}
						</a>
					))}
				</nav>
				<p className="mt-6 text-xs text-muted-foreground">
					© {new Date().getFullYear()} {BRAND.legalEntity}
				</p>
			</main>
		</div>
	);
}
