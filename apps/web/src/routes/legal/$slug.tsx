import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { BRAND } from "@workspace/config/brand";
import { LEGAL_DOCUMENTS } from "@workspace/config/legal";
import { getLocale, tl } from "@workspace/i18n";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Logo } from "@/components/logo";
import { LEGAL_CONTENT } from "@/lib/legal-content";
import { pageHead } from "@/lib/route-head";

export const Route = createFileRoute("/legal/$slug")({
	beforeLoad: ({ params }) => {
		if (!LEGAL_CONTENT[params.slug]) throw notFound();
	},
	head: (args) => {
		const doc = LEGAL_CONTENT[args.params.slug];
		return pageHead({ title: doc ? doc.title[getLocale()] : undefined })(args);
	},
	component: LegalPage,
});

function LegalPage() {
	const { slug } = Route.useParams();
	const doc = LEGAL_CONTENT[slug];
	if (!doc) return null;
	const locale = getLocale();
	const updated = new Date(doc.updated).toLocaleDateString(locale === "en" ? "en-US" : "fr-FR", { dateStyle: "long" });

	return (
		<div className="min-h-screen bg-background">
			<header className="mx-auto flex max-w-3xl items-center justify-between px-6 py-5">
				<Link to="/audit" aria-label="Mentazia">
					<Logo />
				</Link>
				<LanguageSwitcher />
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
						<Link
							key={item.slug}
							to="/legal/$slug"
							params={{ slug: item.slug }}
							className={item.slug === slug ? "font-medium" : "text-muted-foreground hover:text-foreground"}
						>
							{LEGAL_CONTENT[item.slug]?.title[locale] ?? item.title}
						</Link>
					))}
				</nav>
				<p className="mt-6 text-xs text-muted-foreground">
					© {new Date().getFullYear()} {BRAND.legalEntity}
				</p>
			</main>
		</div>
	);
}
