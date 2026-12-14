import { CtaBand, l, MarketingShell } from "../layout";
import { FaqList } from "../pages-main";
import { comparePath, type Localized, PAGES } from "../paths";
import { BEST_FAQ, BEST_TOOLS, COMPARE_INDEX_INTRO, COMPARE_PAGES, type ComparePage, vsPageOf } from "./comparisons";
import { COMPETITORS, type Competitor, competitorById, VERIFIED_ON } from "./competitors";
import { compareCopy } from "./heads";
import { CRITERIA, type CriterionId, mentaziaColumn } from "./mentazia";
import {
	CardLink,
	CheckList,
	Disclosure,
	ExternalLink,
	formatDate,
	Hero,
	PillLinks,
	Section,
	SourceList,
	sectionCrumbs,
} from "./ui";

type Column = { name: string; values: Record<CriterionId, Localized> };

const MENTAZIA = "Mentazia";
/** Alternatives shown beside the original tool in the at-a-glance table. */
const GLANCE_ALTERNATIVES = 2;

function ComparisonTable({
	columns,
	rows,
	caption,
}: {
	columns: Column[];
	rows: readonly CriterionId[];
	caption: string;
}) {
	const labels = new Map(CRITERIA.map((criterion) => [criterion.id, criterion.label]));
	return (
		<div className="overflow-x-auto rounded-2xl border">
			<table className="w-full min-w-[640px] border-collapse text-left text-sm">
				<caption className="px-4 pt-4 text-left text-sm text-muted-foreground">{caption}</caption>
				<thead>
					<tr className="border-b bg-muted/40">
						<th scope="col" className="px-4 py-3 font-semibold">
							{l({ fr: "Critère", en: "Criterion" })}
						</th>
						{columns.map((column) => (
							<th key={column.name} scope="col" className="px-4 py-3 font-semibold">
								{column.name}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => (
						<tr key={row} className="border-b align-top last:border-0">
							<th scope="row" className="px-4 py-3 font-medium">
								{l(labels.get(row) ?? { fr: row, en: row })}
							</th>
							{columns.map((column) => (
								<td key={column.name} className="px-4 py-3 text-muted-foreground">
									{l(column.values[row])}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function NewcomerNotice() {
	return (
		<Disclosure>
			{l({
				fr: "Cette page est publiée par Mentazia, qui est donc partie prenante. Mentazia est un nouvel acteur, lancé en 2026, sans résultats clients publiés à ce jour. Chaque fait sur un autre outil renvoie à sa page officielle, avec sa date de lecture ; dernière revue le ",
				en: "This page is published by Mentazia, an interested party. Mentazia is a new entrant, launched in 2026, with no published customer results yet. Every fact about another tool links to its official page, with the day it was read; last reviewed on ",
			})}
			<time dateTime={VERIFIED_ON}>{formatDate(VERIFIED_ON)}</time>.
		</Disclosure>
	);
}

function BestForCards({ items }: { items: Array<{ name: string; text: Localized }> }) {
	return (
		<div className="grid gap-4 sm:grid-cols-2">
			{items.map((item) => (
				<div key={item.name} className="rounded-2xl border p-5">
					<h3 className="font-semibold">
						{l({ fr: `${item.name} est le meilleur choix pour…`, en: `${item.name} is the best choice for…` })}
					</h3>
					<p className="mt-2 text-muted-foreground">{l(item.text)}</p>
				</div>
			))}
		</div>
	);
}

const ALL_ROWS = CRITERIA.map((criterion) => criterion.id);

function RelatedComparisons({ exclude }: { exclude: string }) {
	const links = COMPARE_PAGES.filter((page) => l(page.slug) !== exclude).map((page) => ({
		href: l(comparePath(page.slug)),
		label: l(compareCopy(page).h1),
	}));
	return (
		<Section title={l({ fr: "Autres comparatifs", en: "Other comparisons" })}>
			<PillLinks links={links} />
		</Section>
	);
}

function VsBody({ competitor }: { competitor: Competitor }) {
	return (
		<div className="mx-auto max-w-5xl space-y-14 px-6 pb-6">
			<Section id="tableau" title={l({ fr: "Comparatif point par point", en: "Point-by-point comparison" })}>
				<ComparisonTable
					caption={l({
						fr: `Mentazia et ${competitor.name}, selon leurs pages officielles`,
						en: `Mentazia and ${competitor.name}, according to their official pages`,
					})}
					rows={ALL_ROWS}
					columns={[
						{ name: MENTAZIA, values: mentaziaColumn() },
						{ name: competitor.name, values: competitor.column },
					]}
				/>
			</Section>
			<Section title={l({ fr: `Ce que ${competitor.name} fait mieux`, en: `What ${competitor.name} does better` })}>
				<CheckList items={competitor.better} />
			</Section>
			<Section title={l({ fr: "Où Mentazia se distingue", en: "Where Mentazia stands out" })}>
				<CheckList items={competitor.mentaziaEdge} />
			</Section>
			<Section title={l({ fr: "Pour qui chaque outil est le meilleur choix", en: "Who each tool suits best" })}>
				<BestForCards
					items={[
						{ name: competitor.name, text: competitor.bestFor },
						{ name: MENTAZIA, text: competitor.mentaziaBestFor },
					]}
				/>
			</Section>
			<Section id="faq" title={l({ fr: "Questions fréquentes", en: "Frequently asked questions" })}>
				<FaqList faqs={competitor.faq} />
			</Section>
			<SourceList sources={competitor.sources} verifiedOn={VERIFIED_ON} />
		</div>
	);
}

function AlternativesBody({ page }: { page: Extract<ComparePage, { kind: "alternatives" }> }) {
	const sources = page.picks.flatMap((pick) => (pick.id === "mentazia" ? [] : competitorById(pick.id).sources));
	return (
		<div className="mx-auto max-w-4xl space-y-14 px-6 pb-6">
			<Section title={l({ fr: "Les options, et quand les choisir", en: "The options, and when to pick them" })}>
				<ol className="space-y-4">
					{page.picks.map((pick, index) => {
						const competitor = pick.id === "mentazia" ? null : competitorById(pick.id);
						return (
							<li key={pick.id} className="rounded-2xl border p-5">
								<h3 className="text-lg font-semibold">
									{index + 1}. {competitor ? competitor.name : MENTAZIA}
								</h3>
								<p className="mt-2 text-muted-foreground">{l(pick.why)}</p>
								{competitor && (
									<p className="mt-3 flex flex-wrap gap-4 text-sm">
										<a
											href={l(comparePath(vsPageOf(competitor).slug))}
											className="font-medium text-primary underline underline-offset-2 hover:no-underline"
										>
											{l({ fr: `Mentazia vs ${competitor.name}`, en: `Mentazia vs ${competitor.name}` })}
										</a>
										<ExternalLink href={competitor.site}>
											{l({ fr: `Site de ${competitor.name}`, en: `${competitor.name} website` })}
										</ExternalLink>
									</p>
								)}
							</li>
						);
					})}
				</ol>
			</Section>
			<Section title={l({ fr: "Prix et essais en un coup d’œil", en: "Prices and trials at a glance" })}>
				<ComparisonTable
					caption={l({ fr: "Selon les pages officielles", en: "According to official pages" })}
					rows={["price", "free", "engines"]}
					columns={[
						{ name: page.competitor.name, values: page.competitor.column },
						...page.picks
							.filter((pick) => pick.id !== "mentazia" && pick.id !== page.competitor.id)
							.slice(0, GLANCE_ALTERNATIVES)
							.map((pick) => ({ name: competitorById(pick.id).name, values: competitorById(pick.id).column })),
						{ name: MENTAZIA, values: mentaziaColumn() },
					]}
				/>
			</Section>
			<Section id="faq" title={l({ fr: "Questions fréquentes", en: "Frequently asked questions" })}>
				<FaqList faqs={page.faq} />
			</Section>
			<SourceList sources={[...page.competitor.sources, ...sources]} verifiedOn={VERIFIED_ON} />
		</div>
	);
}

function BestBody() {
	const tools: Array<{ name: string; values: Record<CriterionId, Localized>; bestFor: Localized; href?: string }> = [
		...COMPETITORS.map((competitor) => ({
			name: competitor.name,
			values: competitor.column,
			bestFor: competitor.bestFor,
			href: l(comparePath(vsPageOf(competitor).slug)),
		})),
		{
			name: MENTAZIA,
			values: mentaziaColumn(),
			bestFor: {
				fr: "Une marque ou une agence francophone, en Afrique ou en Europe, qui veut payer en FCFA ou en euros, suivre son propre pays et appliquer les corrections sur son site. À savoir : c’est un nouvel acteur.",
				en: "A French-speaking brand or agency, in Africa or Europe, that wants to pay in CFA francs or euros, track its own country and apply fixes on its site. Note: it is a new entrant.",
			},
		},
	];
	return (
		<div className="mx-auto max-w-5xl space-y-14 px-6 pb-6">
			<Section title={l({ fr: "Comment nous avons comparé", en: "How we compared" })}>
				<p className="text-lg">
					{l({
						fr: "Nous avons relevé, sur la page tarifs ou la documentation officielle de chaque outil, le prix affiché, l’existence d’une offre gratuite ou d’un essai, et les IA suivies. Nous n’avons pas testé ces outils en profondeur et ne donnons pas de note : le bon choix dépend de votre budget, de vos marchés et des outils que vous utilisez déjà.",
						en: "On each tool’s pricing page or official documentation, we noted the listed price, whether there is a free plan or trial, and the AI engines tracked. We did not test these tools in depth and give no score: the right choice depends on your budget, your markets and the tools you already use.",
					})}
				</p>
			</Section>
			<Section title={l({ fr: "Tableau comparatif", en: "Comparison table" })}>
				<ComparisonTable
					caption={l({
						fr: "Selon les pages officielles de chaque outil",
						en: "According to each tool’s official pages",
					})}
					rows={["price", "free", "engines", "geo"]}
					columns={tools.map((tool) => ({ name: tool.name, values: tool.values }))}
				/>
			</Section>
			<Section title={l({ fr: "Le meilleur choix selon votre situation", en: "The best choice for your situation" })}>
				<div className="grid gap-4 sm:grid-cols-2">
					{tools.map((tool) => (
						<div key={tool.name} className="rounded-2xl border p-5">
							<h3 className="font-semibold">{tool.name}</h3>
							<p className="mt-2 text-muted-foreground">{l(tool.bestFor)}</p>
							{tool.href && (
								<a
									href={tool.href}
									className="mt-3 inline-block text-sm font-medium text-primary underline underline-offset-2 hover:no-underline"
								>
									{l({ fr: `Comparer avec Mentazia`, en: "Compare with Mentazia" })}
									<span className="sr-only"> ({tool.name})</span>
								</a>
							)}
						</div>
					))}
				</div>
			</Section>
			<Section id="faq" title={l({ fr: "Questions fréquentes", en: "Frequently asked questions" })}>
				<FaqList faqs={BEST_FAQ} />
			</Section>
			<SourceList sources={COMPETITORS.flatMap((competitor) => competitor.sources)} verifiedOn={VERIFIED_ON} />
		</div>
	);
}

const INTRO_BY_KIND: Record<ComparePage["kind"], (page: ComparePage) => Localized> = {
	vs: (page) => (page.kind === "vs" ? page.competitor.intro : COMPARE_INDEX_INTRO),
	alternatives: (page) => (page.kind === "alternatives" ? page.intro : COMPARE_INDEX_INTRO),
	best: () => ({
		fr: "Huit plateformes pour mesurer et améliorer la visibilité d’une marque dans ChatGPT, Gemini, Perplexity et Google AI, comparées sur leurs prix et fonctions publiés, avec une recommandation par situation, y compris quand un concurrent convient mieux que Mentazia.",
		en: "Eight platforms to measure and improve a brand’s visibility in ChatGPT, Gemini, Perplexity and Google AI, compared on their published prices and features, with a recommendation per situation, including when a competitor suits you better than Mentazia.",
	}),
};

function CompareBody({ page }: { page: ComparePage }) {
	if (page.kind === "vs") return <VsBody competitor={page.competitor} />;
	if (page.kind === "alternatives") return <AlternativesBody page={page} />;
	return <BestBody />;
}

export function ComparePageView({ page }: { page: ComparePage }) {
	const copy = compareCopy(page);
	const path = comparePath(page.slug);
	return (
		<MarketingShell alternate={path}>
			<Hero title={l(copy.h1)} text={l(INTRO_BY_KIND[page.kind](page))} crumbs={sectionCrumbs("compare", l(copy.h1))}>
				<NewcomerNotice />
			</Hero>
			<CompareBody page={page} />
			<div className="mx-auto max-w-5xl px-6 pt-8">
				<RelatedComparisons exclude={l(page.slug)} />
			</div>
			<CtaBand
				title={l({ fr: "Jugez sur pièces, gratuitement", en: "Judge for yourself, for free" })}
				text={l({
					fr: "Le test IA pose votre question à plusieurs IA en direct et montre qui elles recommandent. Sans compte.",
					en: "The AI check asks several AIs your question live and shows who they recommend. No account needed.",
				})}
			/>
		</MarketingShell>
	);
}

export function CompareIndexPage() {
	return (
		<MarketingShell alternate={PAGES.compare}>
			<Hero
				title={l({ fr: "Comparatifs des outils de GEO", en: "GEO tool comparisons" })}
				text={l(COMPARE_INDEX_INTRO)}
				crumbs={sectionCrumbs("compare")}
			>
				<NewcomerNotice />
			</Hero>
			<section className="mx-auto grid max-w-6xl gap-5 px-6 pb-10 sm:grid-cols-2 lg:grid-cols-3">
				{[BEST_TOOLS, ...COMPARE_PAGES.filter((page) => page.kind !== "best")].map((page) => (
					<CardLink
						key={page.slug.fr}
						href={l(comparePath(page.slug))}
						title={l(compareCopy(page).h1)}
						text={l(compareCopy(page).description)}
						cta={l({ fr: "Lire le comparatif", en: "Read the comparison" })}
					/>
				))}
			</section>
			<CtaBand
				title={l({ fr: "Les IA recommandent-elles votre marque ?", en: "Does AI recommend your brand?" })}
				text={l({ fr: "Gratuit, sans compte, en moins d’une minute.", en: "Free, no account, in under a minute." })}
			/>
		</MarketingShell>
	);
}
