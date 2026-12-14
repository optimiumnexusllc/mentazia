import { getLocale } from "@workspace/i18n";
import type { PublicStudyView } from "@/server/case-studies-public-fn";
import { fitDescription, fitTitle } from "./heads";
import { caseStudyPath, PAGES } from "./paths";
import { articleLd, breadcrumbLd, marketingHead } from "./seo";

const HOME = { fr: "Accueil", en: "Home" };
const crumb = (name: { fr: string; en: string }, path: { fr: string; en: string }) => ({
	name: name[getLocale()],
	path: path[getLocale()],
});

export function methodologyHead() {
	return marketingHead({
		path: PAGES.methodology,
		interactive: true,
		title: { fr: "Méthodologie de mesure · Mentazia", en: "Measurement Methodology · Mentazia" },
		description: {
			fr: "Comment Mentazia mesure la visibilité des marques dans les IA : moteurs, fréquence, pays, intervalle de confiance, vérification des robots et limites.",
			en: "How Mentazia measures brand visibility in AI: engines, frequency, country, confidence interval, crawler verification and limits.",
		},
		jsonLd: [
			breadcrumbLd([crumb(HOME, PAGES.home), crumb({ fr: "Méthodologie", en: "Methodology" }, PAGES.methodology)]),
		],
	});
}

export function caseStudiesHead() {
	return marketingHead({
		path: PAGES.caseStudies,
		title: { fr: "Études de cas · Mentazia", en: "Case Studies · Mentazia" },
		description: {
			fr: "Résultats de marques suivies par Mentazia, avant et après leur plan d’action GEO, avec les vrais chiffres et leur marge d’incertitude.",
			en: "Results of brands tracked by Mentazia, before and after their GEO action plan, with the real figures and their margin of uncertainty.",
		},
		jsonLd: [
			breadcrumbLd([crumb(HOME, PAGES.home), crumb({ fr: "Études de cas", en: "Case studies" }, PAGES.caseStudies)]),
		],
	});
}

export function caseStudyHead(study: PublicStudyView) {
	const path = caseStudyPath(study.slug);
	const locale = getLocale() === "en" ? "en" : "fr";
	return marketingHead({
		path,
		title: { fr: fitTitle([study.data.headline.fr]), en: fitTitle([study.data.headline.en]) },
		description: {
			fr: fitDescription(study.data.summary[0]?.fr ?? study.data.headline.fr),
			en: fitDescription(study.data.summary[0]?.en ?? study.data.headline.en),
		},
		ogType: "article",
		// The weekly chart answers hover and focus.
		interactive: true,
		...(study.publishedAt ? { article: { publishedTime: study.publishedAt } } : {}),
		jsonLd: [
			...(study.publishedAt
				? [
						articleLd({
							path: path[locale],
							headline: study.data.headline[locale],
							description: study.data.summary[0]?.[locale] ?? study.data.headline[locale],
							locale,
							datePublished: study.publishedAt,
						}),
					]
				: []),
			breadcrumbLd([
				crumb(HOME, PAGES.home),
				crumb({ fr: "Études de cas", en: "Case studies" }, PAGES.caseStudies),
				{ name: study.displayName, path: path[locale] },
			]),
		],
	});
}

export function barometerHead() {
	return marketingHead({
		path: PAGES.barometer,
		title: { fr: "Baromètre de la visibilité IA · Mentazia", en: "AI Visibility Barometer · Mentazia" },
		description: {
			fr: "Quelles marques les IA citent-elles, secteur par secteur, en Afrique francophone ? Relevés mensuels, méthode publique, marge d’incertitude affichée.",
			en: "Which brands do AI name, sector by sector, in French-speaking Africa? Monthly readings, public method, margin of uncertainty shown.",
		},
		jsonLd: [
			breadcrumbLd([crumb(HOME, PAGES.home), crumb({ fr: "Baromètre IA", en: "AI barometer" }, PAGES.barometer)]),
		],
	});
}
