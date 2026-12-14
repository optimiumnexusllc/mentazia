import { COMPARE_PAGES } from "../acquisition/comparisons";
import { COUNTRIES } from "../acquisition/countries";
import { compareCopy } from "../acquisition/heads";
import { USE_CASES } from "../acquisition/use-cases";
/**
 * Mentazia's own llms.txt and llms-full.txt (format: https://llmstxt.org): an
 * H1, a one-paragraph summary, the official facts, then H2 lists of links. The
 * links point to each page's Markdown version. Pages added to PAGES appear on
 * their own, under "More pages" until they get a label here.
 */

import { BRAND } from "@workspace/config/brand";
import type { Locale } from "@workspace/i18n";
import { markdownPath } from "@workspace/lib/edge/paths";
import { CITIES, GLOSSARY, INDUSTRIES } from "../content";
import { llmsFullTxt as siteFullText } from "../feeds";
import { GUIDE_TITLE } from "../guide";
import {
	absolute,
	comparePath,
	countryPath,
	industryPath,
	type Localized,
	locationPath,
	PAGES,
	type PageKey,
	resourcePath,
	termPath,
	useCasePath,
} from "../paths";
import { ARTICLES } from "../resources/articles";
import { BOILERPLATE, type BrandSettings, factText, officialFacts, WHAT_IT_DOES } from "./facts";

export const GOOGLE_AI_FEATURES_URL = "https://developers.google.com/search/docs/appearance/ai-features";

interface PageLabel {
	readonly title: Localized;
	readonly note?: Localized;
}

const PAGE_LABELS: Partial<Record<PageKey, PageLabel>> = {
	press: {
		title: {
			fr: "Mentazia en bref : faits officiels et presse",
			en: "Mentazia at a glance: official facts and press kit",
		},
		note: {
			fr: "éditeur, marchés, offres et prix, langues, logos, contact presse",
			en: "publisher, markets, plans and prices, languages, logos, press contact",
		},
	},
	home: { title: { fr: "Accueil", en: "Home" } },
	howItWorks: {
		title: { fr: "Comment ça marche", en: "How it works" },
		note: {
			fr: "la méthode en 5 étapes, avec des délais réalistes",
			en: "the 5-step method: setup, daily measurement, diagnosis, action, verification, with realistic timings",
		},
	},
	features: { title: { fr: "Fonctionnalités", en: "Features" } },
	pricing: { title: { fr: "Tarifs", en: "Pricing" } },
	services: {
		title: { fr: "Accompagnement GEO", en: "GEO services" },
		note: {
			fr: "rédaction, relations presse, fiches sur les sites que les IA citent ; chaque livrable validé par le client",
			en: "done-for-you writing, press relations, listings on the sites AI cites; every deliverable approved by the customer",
		},
	},
	aiCheck: {
		title: { fr: "Test IA gratuit", en: "Free AI check" },
		note: {
			fr: "pose une question de client à jusqu’à trois IA en direct et montre si la marque est citée",
			en: "asks a customer’s question to up to three AI engines live and shows whether the brand is named, its rank and who is recommended instead",
		},
	},
	audit: {
		title: { fr: "Audit GEO gratuit", en: "Free GEO site audit" },
		note: {
			fr: "robots IA, contenu lisible sans JavaScript, sitemap, llms.txt, données structurées",
			en: "checks AI crawlers, content readable without JavaScript, sitemap, llms.txt and structured data, and generates the fixes",
		},
	},
	guide: { title: GUIDE_TITLE },
	methodology: { title: { fr: "Méthodologie de mesure", en: "Measurement methodology" } },
	barometer: { title: { fr: "Baromètre de la visibilité IA", en: "AI visibility barometer" } },
	caseStudies: { title: { fr: "Études de cas", en: "Case studies" } },
	about: { title: { fr: "À propos", en: "About" } },
	industries: { title: { fr: "Visibilité IA par secteur", en: "AI visibility by industry" } },
	locations: { title: { fr: "Visibilité IA par ville", en: "AI visibility by city" } },
	glossary: { title: { fr: "Glossaire du GEO", en: "Glossary of GEO and AI search" } },
	compare: {
		title: { fr: "Comparatifs des outils GEO", en: "GEO tool comparisons" },
		note: {
			fr: "Mentazia face à Profound, Peec AI, AthenaHQ, Scrunch, Otterly, Ahrefs et Semrush, sources datées",
			en: "Mentazia against Profound, Peec AI, AthenaHQ, Scrunch, Otterly, Ahrefs and Semrush, with dated sources",
		},
	},
	resources: { title: { fr: "Ressources : articles sur le GEO", en: "Resources: articles on GEO" } },
	countries: { title: { fr: "Visibilité IA par pays", en: "AI visibility by country" } },
	useCases: { title: { fr: "Cas d’usage", en: "Use cases" } },
};

const START_HERE: readonly PageKey[] = ["press", "home", "howItWorks", "features", "pricing", "services", "about"];
const FREE_TOOLS: readonly PageKey[] = ["aiCheck", "audit"];
const RESOURCES: readonly PageKey[] = [
	"guide",
	"methodology",
	"barometer",
	"caseStudies",
	"glossary",
	"compare",
	"resources",
];
const LISTINGS: readonly PageKey[] = ["industries", "locations", "countries", "useCases", "resources"];
const CURATED = new Set<PageKey>([...START_HERE, ...FREE_TOOLS, ...RESOURCES, ...LISTINGS]);

const mdLink = (title: string, path: string, note?: string) =>
	`- [${title}](${absolute(markdownPath(path))})${note ? `: ${note}` : ""}`;

function pageLink(key: PageKey, locale: Locale): string {
	const label = PAGE_LABELS[key];
	return mdLink(label?.title[locale] ?? key, PAGES[key][locale], label?.note?.[locale]);
}

/** Pages added to PAGES without a place in the curated sections, so none is ever left out. */
export function uncuratedPages(): PageKey[] {
	return (Object.keys(PAGES) as PageKey[]).filter((key) => !CURATED.has(key));
}

function factLines(settings: BrandSettings, locale: Locale): string[] {
	const colon = locale === "fr" ? " : " : ": ";
	const facts = officialFacts(settings).map((fact) => `- ${fact.label[locale]}${colon}${factText(fact, locale)}`);
	const profiles = settings.sameAs.length
		? [`- ${locale === "fr" ? "Profils officiels" : "Official profiles"}${colon}${settings.sameAs.join(", ")}`]
		: [];
	return [...facts, ...profiles];
}

/** What these files are for, and the honest caveat about them. */
function aboutTheseFiles(): string[] {
	return [
		"### About this file",
		"",
		`Every page of this site has a Markdown version at the same address plus \`.md\` (\`/index.md\` for the home page), also served at the page's own address to clients that send \`Accept: text/markdown\`. It is written from the page's own content, never from a separate text.`,
		"",
		`Whether llms.txt helps is debated: Google says its Search does not use llms.txt or Markdown versions and needs no special file for its AI features (${GOOGLE_AI_FEATURES_URL}). ${BRAND.name} publishes them for the other assistants that read them, because they are cheap to keep accurate when generated from the site itself.`,
		"",
	];
}

export function mentaziaLlmsTxt(settings: BrandSettings): string {
	const more = uncuratedPages();
	return [
		`# ${BRAND.name}`,
		"",
		`> ${WHAT_IT_DOES.en} Built in French and English, first for French-speaking Africa and Europe. Published by ${BRAND.legalEntity}.`,
		"",
		"### Key facts",
		"",
		...factLines(settings, "en"),
		"",
		"### Faits clés (français)",
		"",
		...factLines(settings, "fr"),
		"",
		...aboutTheseFiles(),
		"## Start here",
		"",
		...START_HERE.map((key) => pageLink(key, "en")),
		"",
		"## Free tools",
		"",
		...FREE_TOOLS.map((key) => pageLink(key, "en")),
		"",
		"## Guides and research",
		"",
		...RESOURCES.map((key) => pageLink(key, "en")),
		...GLOSSARY.map((term) => mdLink(term.term.en, termPath(term.slug).en)),
		"",
		"## Industries",
		"",
		pageLink("industries", "en"),
		...INDUSTRIES.map((industry) =>
			mdLink(`GEO for ${industry.name.en.toLowerCase()}`, industryPath(industry.slug).en),
		),
		"",
		"## Locations",
		"",
		pageLink("locations", "en"),
		...CITIES.map((city) => mdLink(`GEO in ${city.name}, ${city.country.en}`, locationPath(city.slug).en)),
		"",
		"## Resources",
		"",
		pageLink("resources", "en"),
		...ARTICLES.map((article) =>
			mdLink(article.body.en.title, resourcePath(article.slug).en, article.body.en.description),
		),
		"",
		"## Comparisons",
		"",
		pageLink("compare", "en"),
		...COMPARE_PAGES.map((page) => mdLink(compareCopy(page).title.en, comparePath(page.slug).en)),
		"",
		"## Countries",
		"",
		pageLink("countries", "en"),
		...COUNTRIES.map((country) => mdLink(`GEO in ${country.name.en}`, countryPath(country.slug).en)),
		"",
		"## Use cases",
		"",
		pageLink("useCases", "en"),
		...USE_CASES.map((useCase) => mdLink(useCase.name.en, useCasePath(useCase.slug).en)),
		"",
		...(more.length ? ["## More pages", "", ...more.map((key) => pageLink(key, "en")), ""] : []),
		"## En français",
		"",
		...(Object.keys(PAGES) as PageKey[]).map((key) => pageLink(key, "fr")),
		"",
		"## Optional",
		"",
		`- [Full text of this site for language models](${absolute("/llms-full.txt")})`,
		`- [Official facts as JSON-LD](${absolute("/brand-facts.json")}): schema.org Organization`,
		`- [Sitemap](${absolute("/sitemap.xml")})`,
		"",
	].join("\n");
}

/** The site's text from its first section on: its own title gives way to this file's. */
export function withoutTitle(text: string): string {
	const firstSection = text.indexOf("\n## ");
	return firstSection === -1 ? text : text.slice(firstSection + 1);
}

/** The site's full text (from the same content as the pages), under the official facts. */
export function mentaziaLlmsFullTxt(settings: BrandSettings): string {
	const body = withoutTitle(siteFullText());
	return [
		`# ${BRAND.name}: full text`,
		"",
		`> ${BOILERPLATE.en}`,
		"",
		"### Key facts",
		"",
		...factLines(settings, "en"),
		"",
		"### Faits clés (français)",
		"",
		...factLines(settings, "fr"),
		"",
		...aboutTheseFiles(),
		body,
	].join("\n");
}
