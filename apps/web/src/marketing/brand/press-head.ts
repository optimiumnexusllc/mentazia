import { getLocale } from "@workspace/i18n";
import { absolute, PAGES, SITE_URL } from "../paths";
import { breadcrumbLd, marketingHead } from "../seo";
import { PRESS_INTRO, PRESS_TITLE } from "./facts";

export function pressHead() {
	const locale = getLocale();
	return marketingHead({
		path: PAGES.press,
		title: { fr: "Mentazia en bref : faits officiels et presse", en: "Mentazia at a Glance: Facts and Press Kit" },
		description: {
			fr: "Faits officiels sur Mentazia : éditeur, lancement, ce que fait la plateforme de GEO, marchés, offres et prix, langues, logos et contact presse.",
			en: "Official facts about Mentazia: publisher, launch, what the GEO platform does, markets, plans and prices, languages, logos and press contact.",
		},
		jsonLd: [
			{
				"@type": "WebPage",
				"@id": `${absolute(PAGES.press[locale])}#page`,
				name: PRESS_TITLE[locale],
				description: PRESS_INTRO[locale],
				url: absolute(PAGES.press[locale]),
				inLanguage: locale,
				about: { "@id": `${SITE_URL}/#organization` },
			},
			breadcrumbLd([
				{ name: locale === "fr" ? "Accueil" : "Home", path: PAGES.home[locale] },
				{ name: locale === "fr" ? "Presse" : "Press", path: PAGES.press[locale] },
			]),
		],
	});
}
