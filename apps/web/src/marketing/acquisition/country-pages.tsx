import { IconMapPin, IconMessageChatbot } from "@tabler/icons-react";
import { currencyForCountry, formatMoney, planPrice } from "@workspace/config/currency";
import { PLANS } from "@workspace/config/plans";
import { getLocale } from "@workspace/i18n";
import { languageName, marketFor, marketsByRegion, regionName } from "@workspace/lib/markets";
import { CITIES, INDUSTRIES } from "../content";
import { ENGINES_SHORT } from "../engines";
import { CtaBand, l, MarketingShell, quote } from "../layout";
import { countryPath, industryPath, type Localized, locationPath, PAGES } from "../paths";
import { paymentMethodsIn } from "../payment-methods";
import type { Source } from "./competitors";
import {
	AI_ESTIMATES_SOURCE,
	BING_LOCALIZED,
	COUNTRIES,
	type Country,
	type CountryFigure,
	figuresOf,
	OIF_SOURCE,
} from "./countries";
import { countryCopy } from "./heads";
import { ExternalLink, formatNumber, Hero, PillLinks, Section, SourceList, sectionCrumbs } from "./ui";

const DATAREPORTAL_LABEL = "DataReportal, Digital 2026";

function Figure({ label, value, source }: { label: string; value: string; source: Source }) {
	return (
		<div className="rounded-xl border p-4">
			<dt className="text-sm text-muted-foreground">{label}</dt>
			<dd className="mt-1 text-lg font-semibold">{value}</dd>
			<dd className="mt-1 text-xs">
				<ExternalLink href={source.url}>{source.label}</ExternalLink>
			</dd>
		</div>
	);
}

function KeyFigures({ country }: { country: Country }) {
	const figures = figuresOf(country.code);
	const report: Source = { label: DATAREPORTAL_LABEL, url: country.report };
	const pct = (value: number) => (getLocale() === "fr" ? `${formatNumber(value)} %` : `${formatNumber(value)}%`);
	return (
		<Section title={l({ fr: "Chiffres clés", en: "Key figures" })}>
			<dl className="grid gap-3 sm:grid-cols-2">
				<Figure
					label={l({ fr: "Internautes (fin 2025)", en: "Internet users (late 2025)" })}
					value={l({
						fr: `${formatNumber(figures.internetMillions)} millions, ${pct(figures.internetShare)} de la population`,
						en: `${formatNumber(figures.internetMillions)} million, ${pct(figures.internetShare)} of the population`,
					})}
					source={report}
				/>
				<Figure
					label={l({ fr: "Lignes mobiles", en: "Mobile connections" })}
					value={l({
						fr: `${pct(figures.mobileShare)} de la population`,
						en: `${pct(figures.mobileShare)} of the population`,
					})}
					source={report}
				/>
				<Figure
					label={l({ fr: "Comptes de réseaux sociaux", en: "Social media identities" })}
					value={l({
						fr: `${pct(figures.socialShare)} de la population`,
						en: `${pct(figures.socialShare)} of the population`,
					})}
					source={report}
				/>
				<Figure
					label={l({ fr: "Francophones (estimation 2022)", en: "French speakers (2022 estimate)" })}
					value={l({
						fr: `${formatNumber(figures.francophonesMillions)} millions, ${pct(figures.francophonesShare)} de la population`,
						en: `${formatNumber(figures.francophonesMillions)} million, ${pct(figures.francophonesShare)} of the population`,
					})}
					source={OIF_SOURCE}
				/>
			</dl>
			<p className="text-sm text-muted-foreground">
				{l({
					fr: "Le nombre de lignes mobiles peut dépasser la population : beaucoup de personnes ont plusieurs cartes SIM.",
					en: "Mobile connections can exceed the population: many people hold several SIM cards.",
				})}
			</p>
		</Section>
	);
}

function aiUseFigure(country: Country): CountryFigure | null {
	if (country.aiUse === "microsoft") {
		const share = figuresOf(country.code).generativeAiShare ?? 0;
		return {
			text: {
				fr: `Environ ${formatNumber(share)} % des adultes en âge de travailler utilisent l’IA générative, selon l’estimation de Microsoft pour le premier trimestre 2026 (un modèle fondé sur l’usage observé, pas une enquête).`,
				en: `About ${formatNumber(share)}% of working-age adults use generative AI, according to Microsoft’s estimate for the first quarter of 2026 (a model based on observed usage, not a survey).`,
			},
			source: AI_ESTIMATES_SOURCE,
		};
	}
	return country.aiUse ?? null;
}

function AiUse({ country }: { country: Country }) {
	const figure = aiUseFigure(country);
	return (
		<Section title={l({ fr: "Usage des IA", en: "AI use" })}>
			{figure ? (
				<p className="text-lg">
					{l(figure.text)} <ExternalLink href={figure.source.url}>{figure.source.label}</ExternalLink>
				</p>
			) : (
				<p className="text-lg">
					{l({
						fr: "Nous n’avons pas trouvé de mesure fiable propre à ce pays. L’estimation publiée par Microsoft attribue à plusieurs pays d’Afrique subsaharienne la moyenne de leur région, faute de données suffisantes : nous ne la reprenons pas ici. C’est justement ce que des relevés réels, faits depuis le pays, permettent de combler pour votre marché.",
						en: "We found no reliable measure specific to this country. Microsoft’s published estimate assigns several sub-Saharan African countries their regional average for lack of data, so we do not repeat it here. Real readings, taken from the country, are exactly what fills that gap for your market.",
					})}{" "}
					<ExternalLink href={AI_ESTIMATES_SOURCE.url}>{AI_ESTIMATES_SOURCE.label}</ExternalLink>
				</p>
			)}
		</Section>
	);
}

function Facts({ country }: { country: Country }) {
	return (
		<>
			{country.economy && (
				<Section title={l({ fr: "Économie", en: "Economy" })}>
					<p className="text-lg">
						{l(country.economy.text)}{" "}
						<ExternalLink href={country.economy.source.url}>{country.economy.source.label}</ExternalLink>
					</p>
				</Section>
			)}
			<Section title={l({ fr: "Protection des données", en: "Data protection" })}>
				<p className="text-lg">
					{l(country.law.text)} <ExternalLink href={country.law.source.url}>{country.law.source.label}</ExternalLink>
				</p>
				<p className="text-sm text-muted-foreground">
					{l({
						fr: "Mentazia interroge les IA avec vos questions, sans donnée personnelle de vos clients ; si vous installez le suivi du trafic IA sur votre site, vérifiez vos obligations locales. Ceci n’est pas un conseil juridique.",
						en: "Mentazia asks AI your questions, with no personal data about your customers; if you install AI traffic tracking on your site, check your local obligations. This is not legal advice.",
					})}
				</p>
			</Section>
		</>
	);
}

function plansIn(code: string): string {
	const locale = getLocale();
	const currency = currencyForCountry(code) ?? "usd";
	return (["starter", "pro"] as const)
		.map((key) => `${PLANS[key].name} ${formatMoney(planPrice(key, currency).monthly, currency, locale)}`)
		.join(" · ");
}

function WhatWeMeasure({ country }: { country: Country }) {
	const market = marketFor(country.code);
	const languages = market ? market.languages.map((code) => languageName(code, getLocale())) : [];
	const listed = new Intl.ListFormat(getLocale(), { type: "conjunction" }).format(languages);
	const bing: Localized = BING_LOCALIZED.has(country.code)
		? {
				fr: "Bing AI Mode (Microsoft) peut y être relevé localisé : Bing documente un marché pour ce pays.",
				en: "Bing AI Mode (Microsoft) can be read localized there: Bing documents a market for this country.",
			}
		: {
				fr: "Bing ne documente pas de marché pour ce pays : selon le fournisseur, Bing AI Mode (Microsoft) peut y être relevé sans localisation. Mentazia l’indique sur chaque réponse concernée.",
				en: "Bing documents no market for this country: depending on the provider, Bing AI Mode (Microsoft) may be read unlocalized there. Mentazia flags every such answer.",
			};
	return (
		<Section
			title={l({
				fr: `Ce que Mentazia mesure ${country.inName.fr}`,
				en: `What Mentazia measures ${country.inName.en}`,
			})}
		>
			<ul className="list-disc space-y-2 pl-6 text-lg">
				<li>
					{l({
						fr: `Vos questions posées chaque jour aux IA de votre offre (${ENGINES_SHORT.fr}), comme un internaute ${country.inName.fr}, parmi les 230 pays couverts. La localisation se fait au niveau du pays, pas de la ville.`,
						en: `Your questions asked daily to the AI engines in your plan (${ENGINES_SHORT.en}), as a user ${country.inName.en}, among the 230 countries covered. Localization is by country, not by city.`,
					})}
				</li>
				<li>
					{l({
						fr: `Langues proposées pour ce pays : ${listed}.`,
						en: `Languages offered for this country: ${listed}.`,
					})}
				</li>
				<li>{l(bing)}</li>
				<li>
					{l({
						fr: `Prix : ${plansIn(country.code)} par mois. Paiement : ${paymentMethodsIn(country.code).fr}.`,
						en: `Prices: ${plansIn(country.code)} a month. Payment: ${paymentMethodsIn(country.code).en}.`,
					})}{" "}
					<a href={l(PAGES.pricing)} className="text-primary underline underline-offset-2 hover:no-underline">
						{l({ fr: "Voir tous les tarifs", en: "See all pricing" })}
					</a>
				</li>
			</ul>
		</Section>
	);
}

function Questions({ country }: { country: Country }) {
	return (
		<Section title={l({ fr: "Exemples de questions à suivre", en: "Example questions to track" })}>
			<div className="grid gap-3 sm:grid-cols-2">
				{country.questions.map((question) => (
					<a
						key={question.fr}
						href={l(PAGES.aiCheck)}
						className="flex items-start gap-3 rounded-xl border p-4 transition hover:border-primary/40"
					>
						<IconMessageChatbot aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
						<span>
							{quote(l(question))}
							<span className="mt-1 block text-xs text-primary">
								{l({ fr: "Posez cette question aux IA, gratuitement", en: "Ask the AIs this question, for free" })}
							</span>
						</span>
					</a>
				))}
			</div>
		</Section>
	);
}

function Related({ country }: { country: Country }) {
	const industries = country.industries
		.map((slug) => INDUSTRIES.find((industry) => industry.slug.fr === slug))
		.filter((industry) => industry !== undefined);
	const cities = CITIES.filter((city) => country.cities.includes(city.slug));
	const region = marketFor(country.code)?.region;
	const neighbours = COUNTRIES.filter(
		(other) => other.code !== country.code && marketFor(other.code)?.region === region,
	);
	return (
		<>
			<Section title={l({ fr: "Secteurs à suivre en priorité", en: "Industries to track first" })}>
				<p className="text-sm text-muted-foreground">
					{l({
						fr: "Notre sélection, selon les questions que posent les clients de ces secteurs.",
						en: "Our pick, based on the questions customers in these industries ask.",
					})}
				</p>
				<PillLinks
					links={industries.map((industry) => ({ href: l(industryPath(industry.slug)), label: l(industry.name) }))}
				/>
			</Section>
			{cities.length > 0 && (
				<Section title={l({ fr: "Par ville", en: "By city" })}>
					<PillLinks links={cities.map((city) => ({ href: l(locationPath(city.slug)), label: city.name }))} />
				</Section>
			)}
			{neighbours.length > 0 && (
				<Section title={l({ fr: "Pays voisins", en: "Nearby countries" })}>
					<PillLinks links={neighbours.map((other) => ({ href: l(countryPath(other.slug)), label: l(other.name) }))} />
				</Section>
			)}
		</>
	);
}

function countrySources(country: Country): Source[] {
	const ai = aiUseFigure(country);
	return [
		{ label: DATAREPORTAL_LABEL, url: country.report },
		OIF_SOURCE,
		...(ai ? [ai.source] : [AI_ESTIMATES_SOURCE]),
		...(country.economy ? [country.economy.source] : []),
		country.law.source,
	];
}

export function CountryPage({ country }: { country: Country }) {
	const copy = countryCopy(country);
	return (
		<MarketingShell alternate={countryPath(country.slug)}>
			<Hero title={l(copy.h1)} text={l(country.reading)} crumbs={sectionCrumbs("countries", l(country.name))} />
			<div className="mx-auto max-w-4xl space-y-14 px-6 pb-6">
				<KeyFigures country={country} />
				<AiUse country={country} />
				<WhatWeMeasure country={country} />
				<Questions country={country} />
				<Facts country={country} />
				<Related country={country} />
				<SourceList sources={countrySources(country)} />
			</div>
			<CtaBand
				title={l({
					fr: `Testez votre visibilité IA ${country.inName.fr}`,
					en: `Check your AI visibility ${country.inName.en}`,
				})}
				text={l({ fr: "Gratuit, sans compte, en moins d’une minute.", en: "Free, no account, in under a minute." })}
			/>
		</MarketingShell>
	);
}

export function CountriesPage() {
	const locale = getLocale();
	const covered = new Set(COUNTRIES.map((country) => country.code));
	const groups = marketsByRegion(locale)
		.map((group) => ({
			...group,
			countries: COUNTRIES.filter(
				(country) => covered.has(country.code) && group.markets.some((market) => market.code === country.code),
			),
		}))
		.filter((group) => group.countries.length > 0);
	return (
		<MarketingShell alternate={PAGES.countries}>
			<Hero
				title={l({ fr: "Visibilité IA par pays", en: "AI visibility by country" })}
				text={l({
					fr: "Les IA ne répondent pas la même chose à Abidjan, à Casablanca et à Paris. Pour chaque pays : langues, connexion, usage de l’IA, protection des données et ce que Mentazia y mesure, sources à l’appui.",
					en: "AI does not answer the same in Abidjan, Casablanca and Paris. For each country: languages, connectivity, AI use, data protection and what Mentazia measures there, with sources.",
				})}
				crumbs={sectionCrumbs("countries")}
			/>
			<div className="mx-auto max-w-6xl space-y-10 px-6 pb-10">
				{groups.map((group) => (
					<section key={group.region} className="space-y-4">
						<h2 className="text-2xl font-bold">{regionName(group.region, locale)}</h2>
						<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
							{group.countries.map((country) => (
								<a
									key={country.code}
									href={l(countryPath(country.slug))}
									className="rounded-2xl border p-5 transition hover:border-primary/40"
								>
									<IconMapPin aria-hidden className="size-5 text-primary" />
									<h3 className="mt-2 font-semibold">{l(country.name)}</h3>
								</a>
							))}
						</div>
					</section>
				))}
				<p className="text-muted-foreground">
					{l({
						fr: "Votre pays n’est pas dans la liste ? Mentazia relève les réponses des IA dans 230 pays et territoires.",
						en: "Your country isn’t listed? Mentazia reads AI answers in 230 countries and territories.",
					})}{" "}
					<CardLinkInline />
				</p>
			</div>
		</MarketingShell>
	);
}

function CardLinkInline() {
	return (
		<a href={l(PAGES.locations)} className="text-primary underline underline-offset-2 hover:no-underline">
			{l({ fr: "Voir aussi les pages villes", en: "See the city pages too" })}
		</a>
	);
}
