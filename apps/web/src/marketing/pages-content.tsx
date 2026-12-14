import { IconArrowRight, IconCheck, IconMapPin, IconMessageChatbot } from "@tabler/icons-react";
import { BRAND } from "@workspace/config/brand";
import { getLocale } from "@workspace/i18n";
import { buttonVariants } from "@workspace/ui/components/button";
import { fillQuestion, packFor } from "@/lib/sector-packs";
import { COUNTRIES } from "./acquisition/countries";
import { USE_CASES } from "./acquisition/use-cases";
import { NOT_CLAIMED } from "./brand/facts";
import { CITIES, type City, GLOSSARY, INDUSTRIES, type Industry, type Term } from "./content";
import { GUIDE_FAQ, GUIDE_INTRO, GUIDE_SECTIONS, GUIDE_TITLE, GUIDE_UPDATED } from "./guide";
import { Breadcrumbs, CtaBand, l, MarketingShell, quote } from "./layout";
import { FaqList } from "./pages-main";
import { countryPath, industryPath, locationPath, PAGES, termPath, useCasePath } from "./paths";
import { GuideFurtherReading } from "./resources/pages";

const home = () => ({ name: l({ fr: "Accueil", en: "Home" }), href: l(PAGES.home) });

function PageHero({
	title,
	text,
	crumbs,
}: {
	title: string;
	text: string;
	crumbs: Array<{ name: string; href?: string }>;
}) {
	return (
		<section className="bg-gradient-to-b from-indigo-50/70 to-background">
			<div className="mx-auto max-w-4xl px-6 pt-10 pb-12">
				<Breadcrumbs items={crumbs} />
				<h1 className="mt-6 text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">{title}</h1>
				<p className="mt-5 max-w-3xl text-pretty text-lg text-muted-foreground">{text}</p>
			</div>
		</section>
	);
}

export function GuidePage() {
	const updated = new Intl.DateTimeFormat(getLocale() === "fr" ? "fr-FR" : "en-US", {
		dateStyle: "long",
		timeZone: "UTC",
	}).format(new Date(GUIDE_UPDATED));
	return (
		<MarketingShell alternate={PAGES.guide}>
			<PageHero
				title={l(GUIDE_TITLE)}
				text={l(GUIDE_INTRO)}
				crumbs={[home(), { name: l({ fr: "Guide du GEO", en: "GEO guide" }) }]}
			/>
			<div className="mx-auto grid max-w-6xl gap-10 px-6 pb-10 lg:grid-cols-[220px_1fr]">
				<aside className="hidden lg:block">
					<nav className="sticky top-24 space-y-2 text-sm" aria-label={l({ fr: "Sommaire", en: "Contents" })}>
						<p className="font-semibold">{l({ fr: "Sommaire", en: "Contents" })}</p>
						{GUIDE_SECTIONS.map((section) => (
							<a key={section.id} href={`#${section.id}`} className="block text-muted-foreground hover:text-foreground">
								{l(section.title)}
							</a>
						))}
						<a href="#faq" className="block text-muted-foreground hover:text-foreground">
							FAQ
						</a>
					</nav>
				</aside>
				<article className="max-w-3xl space-y-12">
					<p className="text-sm text-muted-foreground">
						{l({ fr: "Mis à jour le", en: "Updated on" })} <time dateTime={GUIDE_UPDATED}>{updated}</time> ·{" "}
						{BRAND.name}
					</p>
					{GUIDE_SECTIONS.map((section) => (
						<section key={section.id} id={section.id} className="scroll-mt-24 space-y-4">
							<h2 className="text-2xl font-bold">{l(section.title)}</h2>
							{section.paragraphs.map((paragraph) => (
								<p key={paragraph.fr} className="text-lg leading-relaxed text-foreground/90">
									{l(paragraph)}
								</p>
							))}
							{section.bullets && (
								<ul className="space-y-2">
									{section.bullets.map((bullet) => (
										<li key={bullet.fr} className="flex gap-3 text-lg leading-relaxed">
											<IconCheck className="mt-1.5 size-5 shrink-0 text-primary" />
											<span>{l(bullet)}</span>
										</li>
									))}
								</ul>
							)}
						</section>
					))}
					<section id="faq" className="scroll-mt-24 space-y-4">
						<h2 className="text-2xl font-bold">{l({ fr: "Questions fréquentes sur le GEO", en: "GEO FAQ" })}</h2>
						<FaqList faqs={GUIDE_FAQ} />
					</section>
					<GuideFurtherReading />
				</article>
			</div>
			<CtaBand
				title={l({ fr: "Passez de la théorie à la mesure", en: "Go from theory to measurement" })}
				text={l({
					fr: "Le test gratuit vous montre en direct ce que ChatGPT, Perplexity et Gemini répondent sur votre marché.",
					en: "The free check shows you live what ChatGPT, Perplexity and Gemini answer about your market.",
				})}
			/>
		</MarketingShell>
	);
}

export function IndustriesPage() {
	return (
		<MarketingShell alternate={PAGES.industries}>
			<PageHero
				title={l({ fr: "Visibilité IA par secteur", en: "AI visibility by industry" })}
				text={l({
					fr: "Chaque secteur a ses questions. Voici ce que vos clients demandent aux IA, et comment Mentazia vous aide à faire partie des réponses.",
					en: "Every industry has its own questions. Here’s what your customers ask AI, and how Mentazia helps you be part of the answers.",
				})}
				crumbs={[home(), { name: l({ fr: "Secteurs", en: "Industries" }) }]}
			/>
			<section className="mx-auto grid max-w-6xl gap-5 px-6 pb-10 sm:grid-cols-2 lg:grid-cols-3">
				{INDUSTRIES.map((industry) => (
					<a
						key={industry.slug.fr}
						href={l(industryPath(industry.slug))}
						className="rounded-2xl border p-6 transition hover:border-primary/40"
					>
						<h2 className="text-lg font-semibold">{l(industry.name)}</h2>
						<p className="mt-2 text-sm text-muted-foreground">{quote(l(industry.questions[0]))}</p>
						<p className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary">
							{l({ fr: "Voir le secteur", en: "See the industry" })}
							<IconArrowRight className="size-4" />
						</p>
					</a>
				))}
			</section>
			<CtaBand
				title={l({ fr: "Votre secteur n’est pas dans la liste ?", en: "Your industry isn’t listed?" })}
				text={l({
					fr: "Mentazia fonctionne pour toute marque dont les clients demandent conseil à une IA. Testez la vôtre.",
					en: "Mentazia works for any brand whose customers ask AI for advice. Check yours.",
				})}
			/>
		</MarketingShell>
	);
}

/** The industry's ready-made question pack, as Mentazia tracks it. */
function PackPreview({ sector }: { sector: string }) {
	const pack = packFor(sector);
	if (!pack) return null;
	const questions = pack.questions[getLocale()].map((template) => fillQuestion(template, ""));
	return (
		<section className="space-y-4">
			<h2 className="text-2xl font-bold">
				{l({ fr: "Les 10 questions du pack sectoriel", en: "The 10 questions in the industry pack" })}
			</h2>
			<p className="text-muted-foreground">
				{l({
					fr: "Ajoutées en un clic à votre compte, adaptées à votre ville, puis suivies chaque jour sur les IA de votre choix.",
					en: "Added to your account in one click, adapted to your city, then tracked daily on the AI engines you choose.",
				})}
			</p>
			<ol className="grid list-decimal gap-x-8 gap-y-2 pl-6 sm:grid-cols-2">
				{questions.map((question) => (
					<li key={question}>{question}</li>
				))}
			</ol>
		</section>
	);
}

export function IndustryPage({ industry }: { industry: Industry }) {
	const others = INDUSTRIES.filter((other) => other.slug.fr !== industry.slug.fr).slice(0, 6);
	const cities = CITIES.filter((city) => city.focus.includes(industry.slug.fr));
	const useCases = USE_CASES.filter((useCase) => useCase.industries.includes(industry.slug.fr));
	return (
		<MarketingShell alternate={industryPath(industry.slug)}>
			<PageHero
				title={l({
					fr: `Visibilité IA pour ${l(industry.name).toLowerCase()}`,
					en: `AI visibility for ${l(industry.name).toLowerCase()}`,
				})}
				text={l(industry.stakes)}
				crumbs={[
					home(),
					{ name: l({ fr: "Secteurs", en: "Industries" }), href: l(PAGES.industries) },
					{ name: l(industry.name) },
				]}
			/>
			<div className="mx-auto max-w-4xl space-y-14 px-6 pb-6">
				<section className="space-y-4">
					<h2 className="text-2xl font-bold">
						{l({ fr: "Ce que vos clients demandent aux IA", en: "What your customers ask AI" })}
					</h2>
					<div className="grid gap-3 sm:grid-cols-2">
						{industry.questions.map((question) => (
							<a
								key={question.fr}
								href={l(PAGES.aiCheck)}
								className="flex items-start gap-3 rounded-xl border p-4 transition hover:border-primary/40"
							>
								<IconMessageChatbot className="mt-0.5 size-5 shrink-0 text-primary" />
								<span>
									{quote(l(question))}
									<span className="mt-1 block text-xs text-primary">
										{l({ fr: "Posez cette question aux IA, gratuitement", en: "Ask the AIs this question, for free" })}
									</span>
								</span>
							</a>
						))}
					</div>
				</section>
				<PackPreview sector={industry.slug.fr} />
				<section className="space-y-4">
					<h2 className="text-2xl font-bold">
						{l({ fr: "Ce que Mentazia vous apporte", en: "What Mentazia gives you" })}
					</h2>
					<ul className="space-y-3">
						{[
							...industry.wins,
							{
								fr: "Un bilan chaque lundi et une alerte dès qu’un concurrent passe devant.",
								en: "A report every Monday and an alert as soon as a competitor gets ahead.",
							},
							{
								fr: "Un audit technique qui vérifie que les IA peuvent lire votre site, avec les corrections prêtes à copier.",
								en: "A site audit that checks AI can read your site, with fixes ready to paste.",
							},
						].map((win) => (
							<li key={win.fr} className="flex gap-3 text-lg">
								<IconCheck className="mt-1 size-5 shrink-0 text-primary" />
								{l(win)}
							</li>
						))}
					</ul>
				</section>
				{useCases.length > 0 && (
					<p>
						{useCases.map((useCase) => (
							<a
								key={useCase.slug.fr}
								href={l(useCasePath(useCase.slug))}
								className="mr-4 inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2 hover:no-underline"
							>
								{l({ fr: "Cas d’usage :", en: "Use case:" })} {l(useCase.name)}
								<IconArrowRight className="size-4" />
							</a>
						))}
					</p>
				)}
				{cities.length > 0 && (
					<section className="space-y-4">
						<h2 className="text-2xl font-bold">{l({ fr: "Par ville", en: "By city" })}</h2>
						<div className="flex flex-wrap gap-2">
							{cities.map((city) => (
								<a
									key={city.slug}
									href={l(locationPath(city.slug))}
									className="rounded-full border px-3 py-1 text-sm hover:border-primary/40"
								>
									{city.name}
								</a>
							))}
						</div>
					</section>
				)}
				<section className="space-y-4">
					<h2 className="text-2xl font-bold">{l({ fr: "Autres secteurs", en: "Other industries" })}</h2>
					<div className="flex flex-wrap gap-2">
						{others.map((other) => (
							<a
								key={other.slug.fr}
								href={l(industryPath(other.slug))}
								className="rounded-full border px-3 py-1 text-sm hover:border-primary/40"
							>
								{l(other.name)}
							</a>
						))}
					</div>
				</section>
			</div>
			<CtaBand
				title={l({ fr: "Les IA recommandent-elles votre marque ?", en: "Does AI recommend your brand?" })}
				text={l({
					fr: "Posez la question de vos clients à ChatGPT, Perplexity et Gemini, en direct et gratuitement.",
					en: "Ask ChatGPT, Perplexity and Gemini your customers’ question, live and for free.",
				})}
			/>
		</MarketingShell>
	);
}

export function LocationsPage() {
	return (
		<MarketingShell alternate={PAGES.locations}>
			<PageHero
				title={l({ fr: "Visibilité IA par ville", en: "AI visibility by city" })}
				text={l({
					fr: "Les IA adaptent leurs recommandations au lieu de la question. Mentazia suit vos questions locales, ville par ville, en français et en anglais.",
					en: "AI tailors its recommendations to where the question is about. Mentazia tracks your local questions, city by city, in French and English.",
				})}
				crumbs={[home(), { name: l({ fr: "Villes", en: "Locations" }) }]}
			/>
			<section className="mx-auto grid max-w-6xl gap-5 px-6 pb-10 sm:grid-cols-2 lg:grid-cols-4">
				{CITIES.map((city) => (
					<a
						key={city.slug}
						href={l(locationPath(city.slug))}
						className="rounded-2xl border p-6 transition hover:border-primary/40"
					>
						<IconMapPin className="size-5 text-primary" />
						<h2 className="mt-3 text-lg font-semibold">{city.name}</h2>
						<p className="text-sm text-muted-foreground">{l(city.country)}</p>
					</a>
				))}
			</section>
		</MarketingShell>
	);
}

export function LocationPage({ city }: { city: City }) {
	const industries = city.focus
		.map((slug) => INDUSTRIES.find((industry) => industry.slug.fr === slug))
		.filter((industry): industry is Industry => Boolean(industry));
	const country = COUNTRIES.find((candidate) => candidate.cities.includes(city.slug));
	return (
		<MarketingShell alternate={locationPath(city.slug)}>
			<PageHero
				title={l({
					fr: `GEO à ${city.name} : soyez recommandé par l’IA`,
					en: `GEO in ${city.name}: get recommended by AI`,
				})}
				text={l({
					fr: `À ${city.name} (${city.country.fr}) comme ailleurs, vos clients demandent désormais conseil à ChatGPT, Gemini ou Google AI avant de choisir. Mentazia mesure chaque jour si ces IA recommandent votre marque sur vos questions locales, et vous aide à passer devant vos concurrents.`,
					en: `In ${city.name} (${city.country.en}) as everywhere, your customers now ask ChatGPT, Gemini or Google AI for advice before choosing. Mentazia measures daily whether those AIs recommend your brand on your local questions, and helps you get ahead of competitors.`,
				})}
				crumbs={[home(), { name: l({ fr: "Villes", en: "Locations" }), href: l(PAGES.locations) }, { name: city.name }]}
			/>
			<div className="mx-auto max-w-4xl space-y-14 px-6 pb-6">
				<section className="space-y-4">
					<h2 className="text-2xl font-bold">
						{l({ fr: "Un exemple de question locale", en: "An example local question" })}
					</h2>
					<a
						href={l(PAGES.aiCheck)}
						className="flex items-start gap-3 rounded-xl border p-5 transition hover:border-primary/40"
					>
						<IconMessageChatbot className="mt-0.5 size-5 shrink-0 text-primary" />
						<span className="text-lg">
							{quote(l(city.example))}
							<span className="mt-1 block text-sm text-primary">
								{l({ fr: "Voyez qui les IA recommandent, en direct", en: "See who AI recommends, live" })}
							</span>
						</span>
					</a>
				</section>
				<section className="space-y-4">
					<h2 className="text-2xl font-bold">
						{l({ fr: `Secteurs à suivre en priorité à ${city.name}`, en: `Industries to track first in ${city.name}` })}
					</h2>
					<div className="grid gap-3 sm:grid-cols-3">
						{industries.map((industry) => (
							<a
								key={industry.slug.fr}
								href={l(industryPath(industry.slug))}
								className="rounded-xl border p-4 transition hover:border-primary/40"
							>
								<p className="font-medium">{l(industry.name)}</p>
								<p className="mt-1 text-xs text-muted-foreground">{quote(l(industry.questions[0]))}</p>
							</a>
						))}
					</div>
				</section>
				{country && (
					<p>
						<a
							href={l(countryPath(country.slug))}
							className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2 hover:no-underline"
						>
							{l({
								fr: `Langues, usage de l’IA et prix ${country.inName.fr}`,
								en: `Languages, AI use and prices ${country.inName.en}`,
							})}
							<IconArrowRight className="size-4" />
						</a>
					</p>
				)}
				<section className="space-y-4">
					<h2 className="text-2xl font-bold">{l({ fr: "Comment ça marche", en: "How it works" })}</h2>
					<ol className="list-decimal space-y-2 pl-6 text-lg">
						<li>
							{l({
								fr: `Vous listez les questions que vos clients de ${city.name} posent aux IA.`,
								en: `You list the questions your customers in ${city.name} ask AI.`,
							})}
						</li>
						<li>
							{l({
								fr: "Mentazia les pose chaque jour aux IA de votre choix et mesure qui est recommandé.",
								en: "Mentazia asks them daily to the AI engines you choose and measures who gets recommended.",
							})}
						</li>
						<li>
							{l({
								fr: "Vous recevez un plan d’action : corrections techniques, contenus, sources locales où être présent.",
								en: "You get an action plan: technical fixes, content, local sources to be present on.",
							})}
						</li>
					</ol>
				</section>
			</div>
			<CtaBand
				title={l({ fr: `Testez votre visibilité IA à ${city.name}`, en: `Check your AI visibility in ${city.name}` })}
				text={l({ fr: "Gratuit, sans compte, en moins d’une minute.", en: "Free, no account, in under a minute." })}
			/>
		</MarketingShell>
	);
}

export function GlossaryPage() {
	const sorted = [...GLOSSARY].sort((a, b) => l(a.term).localeCompare(l(b.term), getLocale()));
	return (
		<MarketingShell alternate={PAGES.glossary}>
			<PageHero
				title={l({ fr: "Glossaire du GEO et de la recherche par IA", en: "Glossary of GEO and AI search" })}
				text={l({
					fr: "Les termes à connaître pour comprendre et améliorer la visibilité d’une marque dans ChatGPT, Gemini, Perplexity et Google AI.",
					en: "The terms to know to understand and improve a brand’s visibility in ChatGPT, Gemini, Perplexity and Google AI.",
				})}
				crumbs={[home(), { name: l({ fr: "Glossaire", en: "Glossary" }) }]}
			/>
			<dl className="mx-auto max-w-4xl divide-y px-6 pb-10">
				{sorted.map((term) => (
					<div key={term.slug.fr} id={l(term.slug)} className="scroll-mt-24 py-6">
						<dt className="text-xl font-semibold">
							<a href={l(termPath(term.slug))} className="hover:text-primary">
								{l(term.term)}
							</a>
						</dt>
						<dd className="mt-2 text-muted-foreground">{l(term.definition)}</dd>
					</div>
				))}
			</dl>
		</MarketingShell>
	);
}

export function TermPage({ term }: { term: Term }) {
	const related = term.related
		.map((slug) => GLOSSARY.find((other) => other.slug.fr === slug))
		.filter((other): other is Term => Boolean(other));
	return (
		<MarketingShell alternate={termPath(term.slug)}>
			<PageHero
				title={l(term.term)}
				text={l(term.definition)}
				crumbs={[
					home(),
					{ name: l({ fr: "Glossaire", en: "Glossary" }), href: l(PAGES.glossary) },
					{ name: l(term.term) },
				]}
			/>
			<div className="mx-auto max-w-4xl space-y-8 px-6 pb-6">
				{related.length > 0 && (
					<section className="space-y-3">
						<h2 className="text-xl font-bold">{l({ fr: "Termes liés", en: "Related terms" })}</h2>
						<div className="flex flex-wrap gap-2">
							{related.map((other) => (
								<a
									key={other.slug.fr}
									href={l(termPath(other.slug))}
									className="rounded-full border px-3 py-1 text-sm hover:border-primary/40"
								>
									{l(other.term)}
								</a>
							))}
						</div>
					</section>
				)}
				<p>
					<a
						href={l(PAGES.guide)}
						className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2 hover:no-underline"
					>
						{l({ fr: "Lire le guide complet du GEO", en: "Read the complete GEO guide" })}
						<IconArrowRight className="size-4" />
					</a>
				</p>
			</div>
			<CtaBand
				title={l({ fr: "Mesurez-le sur votre marque", en: "Measure it on your brand" })}
				text={l({
					fr: "Le test IA gratuit vous montre votre situation réelle en moins d’une minute.",
					en: "The free AI check shows your real situation in under a minute.",
				})}
			/>
		</MarketingShell>
	);
}

export function AboutPage() {
	return (
		<MarketingShell alternate={PAGES.about}>
			<PageHero
				title={l({ fr: "À propos de Mentazia", en: "About Mentazia" })}
				text={l({
					fr: "Mentazia aide les marques à être recommandées par les intelligences artificielles. Nous croyons que la recherche passe des liens aux réponses, et que chaque entreprise, de Paris à Abidjan, doit pouvoir mesurer et améliorer sa place dans ces réponses.",
					en: "Mentazia helps brands get recommended by artificial intelligence. We believe search is moving from links to answers, and that every company, from Paris to Abidjan, should be able to measure and improve its place in those answers.",
				})}
				crumbs={[home(), { name: l({ fr: "À propos", en: "About" }) }]}
			/>
			<div className="mx-auto max-w-4xl space-y-10 px-6 pb-6 text-lg">
				<section className="space-y-3">
					<h2 className="text-2xl font-bold">{l({ fr: "Notre approche", en: "Our approach" })}</h2>
					<p>
						{l({
							fr: "Des chiffres transparents plutôt que des promesses : nous montrons les réponses réelles des IA, la méthode de mesure et les limites de chaque indicateur. Les recommandations des IA ne s’achètent pas ; elles se méritent, avec un site lisible, des contenus utiles et une bonne réputation.",
							en: "Transparent numbers rather than promises: we show real AI answers, the measurement method and the limits of each indicator. AI recommendations can’t be bought; they are earned, with a readable site, useful content and a good reputation.",
						})}
					</p>
				</section>
				<section className="space-y-3">
					<h2 className="text-2xl font-bold">{l({ fr: "L’entreprise", en: "The company" })}</h2>
					<p>
						{l({
							fr: `Mentazia est édité par ${BRAND.legalEntity}, société à responsabilité limitée de l’État du Delaware (États-Unis). Le produit est conçu en français et en anglais, d’abord pour les marchés francophones d’Afrique et d’Europe.`,
							en: `Mentazia is published by ${BRAND.legalEntity}, a Delaware (United States) limited liability company. The product is built in French and English, first for French-speaking markets in Africa and Europe.`,
						})}
					</p>
				</section>
				<section className="space-y-3">
					<h2 className="text-2xl font-bold">
						{l({ fr: "Ce que nous ne promettons pas", en: "What We Don’t Promise" })}
					</h2>
					<p>{l(NOT_CLAIMED)}</p>
				</section>
				<section className="space-y-3">
					<h2 className="text-2xl font-bold">
						{l({ fr: "Presse et faits officiels", en: "Press and Official Facts" })}
					</h2>
					<p>
						{l({
							fr: "Offres et prix, marchés, langues, logos à télécharger et contact presse sont réunis sur une seule page, tenue à jour à partir du catalogue de facturation.",
							en: "Plans and prices, markets, languages, downloadable logos and the press contact are on one page, kept up to date from the billing catalog.",
						})}{" "}
						<a href={l(PAGES.press)} className="text-primary underline underline-offset-2">
							{l({ fr: "Mentazia en bref", en: "Mentazia at a glance" })}
						</a>
					</p>
				</section>
				<section className="space-y-3">
					<h2 className="text-2xl font-bold">Contact</h2>
					<p>
						<a
							href={`mailto:${BRAND.supportEmail}`}
							className="text-primary underline underline-offset-2 hover:no-underline"
						>
							{BRAND.supportEmail}
						</a>
					</p>
					<a href={l(PAGES.aiCheck)} className={buttonVariants()}>
						{l({ fr: "Essayer le test IA gratuit", en: "Try the free AI check" })}
					</a>
				</section>
			</div>
		</MarketingShell>
	);
}
