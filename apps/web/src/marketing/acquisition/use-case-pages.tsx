import { INDUSTRIES } from "../content";
import { CtaBand, l, MarketingShell } from "../layout";
import { FaqList } from "../pages-main";
import { comparePath, industryPath, PAGES, useCasePath } from "../paths";
import { BEST_TOOLS } from "./comparisons";
import { CardLink, CheckList, Hero, PillLinks, Section, sectionCrumbs } from "./ui";
import { USE_CASES, type UseCase } from "./use-cases";

function Does({ useCase }: { useCase: UseCase }) {
	return (
		<Section title={l({ fr: "Ce que Mentazia fait concrètement", en: "What Mentazia actually does" })}>
			<div className="grid gap-4 sm:grid-cols-2">
				{useCase.does.map((item) => (
					<div key={item.title.fr} className="rounded-2xl border p-5">
						<h3 className="font-semibold">{l(item.title)}</h3>
						<p className="mt-2 text-muted-foreground">{l(item.text)}</p>
					</div>
				))}
			</div>
		</Section>
	);
}

function Journey({ useCase }: { useCase: UseCase }) {
	return (
		<Section title={l({ fr: "Le parcours", en: "The journey" })}>
			<ol className="space-y-4">
				{useCase.journey.map((step, index) => (
					<li key={step.title.fr} className="flex gap-4">
						<span
							aria-hidden
							className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground"
						>
							{index + 1}
						</span>
						<div>
							<h3 className="font-semibold">{l(step.title)}</h3>
							<p className="text-muted-foreground">{l(step.text)}</p>
						</div>
					</li>
				))}
			</ol>
		</Section>
	);
}

export function UseCasePage({ useCase }: { useCase: UseCase }) {
	const industries = useCase.industries
		.map((slug) => INDUSTRIES.find((industry) => industry.slug.fr === slug))
		.filter((industry) => industry !== undefined);
	const others = USE_CASES.filter((other) => other.slug.fr !== useCase.slug.fr);
	return (
		<MarketingShell alternate={useCasePath(useCase.slug)}>
			<Hero title={l(useCase.title)} text={l(useCase.intro)} crumbs={sectionCrumbs("useCases", l(useCase.name))} />
			<div className="mx-auto max-w-4xl space-y-14 px-6 pb-6">
				<Section title={l({ fr: "Le problème", en: "The problem" })}>
					<CheckList items={useCase.problems} />
				</Section>
				<Does useCase={useCase} />
				<Journey useCase={useCase} />
				<Section id="faq" title={l({ fr: "Questions fréquentes", en: "Frequently asked questions" })}>
					<FaqList faqs={useCase.faq} />
				</Section>
				<Section title={l({ fr: "Pour aller plus loin", en: "Go further" })}>
					<PillLinks
						links={[
							...industries.map((industry) => ({ href: l(industryPath(industry.slug)), label: l(industry.name) })),
							...others.map((other) => ({ href: l(useCasePath(other.slug)), label: l(other.name) })),
							{
								href: l(comparePath(BEST_TOOLS.slug)),
								label: l({ fr: "Meilleurs outils GEO 2026", en: "Best GEO tools 2026" }),
							},
							{ href: l(PAGES.pricing), label: l({ fr: "Tarifs", en: "Pricing" }) },
						]}
					/>
				</Section>
			</div>
			<CtaBand
				title={l({ fr: "Commencez par un test gratuit", en: "Start with a free check" })}
				text={l({
					fr: "Voyez en direct ce que les IA répondent sur votre marché, sans compte.",
					en: "See live what AI answers about your market, no account needed.",
				})}
			/>
		</MarketingShell>
	);
}

export function UseCasesPage() {
	return (
		<MarketingShell alternate={PAGES.useCases}>
			<Hero
				title={l({ fr: "Cas d’usage", en: "Use cases" })}
				text={l({
					fr: "Ce que Mentazia fait, concrètement, selon votre rôle : les fonctions réelles, le parcours et les limites.",
					en: "What Mentazia actually does for your role: the real features, the journey and the limits.",
				})}
				crumbs={sectionCrumbs("useCases")}
			/>
			<section className="mx-auto grid max-w-6xl gap-5 px-6 pb-10 sm:grid-cols-2 lg:grid-cols-3">
				{USE_CASES.map((useCase) => (
					<CardLink
						key={useCase.slug.fr}
						href={l(useCasePath(useCase.slug))}
						title={l(useCase.name)}
						text={l(useCase.title)}
						cta={l({ fr: "Voir le cas d’usage", en: "See the use case" })}
					/>
				))}
			</section>
		</MarketingShell>
	);
}
