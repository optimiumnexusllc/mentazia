import type { CaseStudyNaming } from "../../db/schema-proof";

export const ANONYMIZED_LABEL_MAX = 80;

/** What a brand administrator agrees to; stored verbatim with the consent. */
export function consentText(
	naming: CaseStudyNaming,
	brandName: string,
	label: string | null,
	locale: "fr" | "en",
): string {
	const shownAs =
		naming === "named"
			? locale === "fr"
				? `sous le nom « ${brandName} »`
				: `under the name “${brandName}”`
			: locale === "fr"
				? `de façon anonyme, sous la description « ${label ?? ""} », sans nom, logo ni adresse de site`
				: `anonymously, described as “${label ?? ""}”, without name, logo or site address`;
	return locale === "fr"
		? `J’autorise Optimium Nexus, LLC (Mentazia) à publier sur mentazia.com et en PDF une étude de cas ${shownAs}, construite à partir des mesures réelles de Mentazia pour cette marque (visibilité et part de voix dans les réponses IA, citations, visites et conversions venues des IA si elles sont mesurées, actions appliquées et leurs dates). Aucun texte de question, nom de concurrent ni donnée personnelle n’y figure. Je peux retirer cet accord à tout moment : l’étude est alors retirée du site immédiatement.`
		: `I allow Optimium Nexus, LLC (Mentazia) to publish on mentazia.com and as a PDF a case study ${shownAs}, built from Mentazia's real measurements for this brand (visibility and share of voice in AI answers, citations, visits and conversions from AI where measured, applied actions and their dates). It contains no question text, competitor name or personal data. I can withdraw this consent at any time: the study is then taken off the site at once.`;
}
