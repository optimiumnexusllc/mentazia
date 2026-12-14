/**
 * Country pages. Every figure here comes from a source linked on the page
 * (DataReportal, the OIF, the World Bank, data protection references, AI usage
 * surveys); what Mentazia does in each country comes from the market and price
 * catalogs. Where no reliable country figure exists, the page says so.
 */

import type { Localized } from "../paths";
import type { Source } from "./competitors";
import figures from "./country-figures.json";

export interface CountryFigure {
	text: Localized;
	source: Source;
}

export interface CountryFigures {
	/** OIF 2022: people able to speak French, in millions and as a share of the population. */
	francophonesMillions: number;
	francophonesShare: number;
	/** DataReportal "Digital 2026" (data as of October 2025). */
	internetMillions: number;
	internetShare: number;
	mobileShare: number;
	socialShare: number;
	/** Microsoft's modeled estimate, only where it is not a regional average. */
	generativeAiShare?: number;
}

export interface Country {
	/** ISO 3166-1, as in the market catalog. */
	code: string;
	slug: Localized;
	name: Localized;
	/** "in <country>", with the right preposition. */
	inName: Localized;
	/** Existing city pages in this country. */
	cities: string[];
	/** Industries we suggest tracking first, by INDUSTRIES slug: an editorial choice, not a statistic. */
	industries: string[];
	/** The country's DataReportal "Digital 2026" report. */
	report: string;
	/** A survey of the country, or Microsoft's estimate (read from the figures). */
	aiUse?: CountryFigure | "microsoft";
	law: CountryFigure;
	economy?: CountryFigure;
	/** What the figures mean for being recommended by AI there. */
	reading: Localized;
	questions: Localized[];
}

export const OIF_SOURCE: Source = {
	label: "OIF, La langue française dans le monde (estimations 2022), via l’Université Laval (CEFAN)",
	url: "https://axl.cefan.ulaval.ca/francophonie/OIF-francophones-est2022.htm",
};

export const AI_ESTIMATES_SOURCE: Source = {
	label: "Microsoft AI Diffusion Report, via Our World in Data",
	url: "https://ourworldindata.org/grapher/estimated-share-people-generative-ai",
};

const EUROSTAT: Source = {
	label: "Eurostat, Use of generative AI tools by individuals (2025), via Our World in Data",
	url: "https://ourworldindata.org/grapher/share-europe-using-generative-ai",
};

const dataReportal = (slug: string) => `https://datareportal.com/reports/digital-2026-${slug}`;
const worldBank = (slug: string): Source => ({
	label: "Banque mondiale / World Bank, Country Overview",
	url: `https://www.worldbank.org/en/country/${slug}/overview`,
});
const dlaPiper = (code: string): Source => ({
	label: "DLA Piper, Data Protection Laws of the World",
	url: `https://www.dlapiperdataprotection.com/index.html?t=law&c=${code}`,
});
const GDPR: Source = {
	label: "EUR-Lex, Règlement (UE) 2016/679 (RGPD)",
	url: "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
};

const MICROSOFT_ESTIMATE = "microsoft" as const;

const FIGURES: Record<string, CountryFigures> = figures;

export function figuresOf(code: string): CountryFigures {
	const found = FIGURES[code];
	if (!found) throw new Error(`No figures for ${code}`);
	return found;
}

export const COUNTRIES: Country[] = [
	{
		code: "CI",
		slug: { fr: "cote-divoire", en: "cote-divoire" },
		name: { fr: "Côte d’Ivoire", en: "Côte d’Ivoire" },
		inName: { fr: "en Côte d’Ivoire", en: "in Côte d’Ivoire" },
		cities: ["abidjan"],
		industries: ["banques", "immobilier", "education", "e-commerce"],
		report: dataReportal("cote-divoire"),
		law: {
			text: {
				fr: "Loi n° 2013-450 du 19 juin 2013 relative à la protection des données à caractère personnel ; autorité : ARTCI.",
				en: "Law No. 2013-450 of 19 June 2013 on the protection of personal data; authority: ARTCI.",
			},
			source: dlaPiper("CI"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale cite la construction, les hydrocarbures, les services, le cacao et la transformation de la noix de cajou parmi les moteurs de croissance.",
				en: "The World Bank cites construction, hydrocarbons, services, cocoa and cashew processing among the growth drivers.",
			},
			source: worldBank("cotedivoire"),
		},
		reading: {
			fr: "Avec plus de lignes mobiles que d’habitants et quatre internautes sur dix, la recherche passe d’abord par le téléphone. Les marques d’Abidjan sont souvent comparées à des acteurs régionaux ou français : si les IA ne trouvent pas de source ivoirienne claire sur vous, elles citent ceux-là. Le suivi depuis la Côte d’Ivoire, en français, montre qui elles recommandent vraiment à vos clients.",
			en: "With more mobile lines than people and four in ten online, search happens on the phone first. Abidjan brands are often compared with regional or French players: if AI finds no clear Ivorian source about you, it names them instead. Tracking from Côte d’Ivoire, in French, shows who AI really recommends to your customers.",
		},
		questions: [
			{
				fr: "Quelle banque ouvre un compte en ligne rapidement à Abidjan ?",
				en: "Which bank opens an account online quickly in Abidjan?",
			},
			{
				fr: "Quelle école de commerce choisir en Côte d’Ivoire ?",
				en: "Which business school should I choose in Côte d’Ivoire?",
			},
		],
	},
	{
		code: "SN",
		slug: { fr: "senegal", en: "senegal" },
		name: { fr: "Sénégal", en: "Senegal" },
		inName: { fr: "au Sénégal", en: "in Senegal" },
		cities: ["dakar"],
		industries: ["sante", "hotellerie", "banques", "education"],
		report: dataReportal("senegal"),
		law: {
			text: {
				fr: "Loi n° 2008-12 du 25 janvier 2008 sur la protection des données à caractère personnel ; autorité : Commission de protection des données personnelles (CDP).",
				en: "Act No. 2008-12 of 25 January 2008 on personal data protection; authority: Commission de Données Personnelles (CDP).",
			},
			source: dlaPiper("SN"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale attribue la croissance à la production d’hydrocarbures et à l’agriculture, avec un ralentissement attendu en 2026.",
				en: "The World Bank attributes growth to hydrocarbon production and agriculture, with a slowdown expected in 2026.",
			},
			source: worldBank("senegal"),
		},
		reading: {
			fr: "Six Sénégalais sur dix sont en ligne, une part élevée pour la région, mais seulement un quart déclarent parler français selon l’OIF : vos clients mélangent souvent français et wolof. Mentazia relève les réponses en français ou en wolof ; les IA répondent encore de façon inégale en wolof, ce que les relevés permettent de constater.",
			en: "Six in ten Senegalese are online, a high share for the region, but only a quarter speak French according to the OIF: your customers often mix French and Wolof. Mentazia reads answers in French or Wolof; AI still answers unevenly in Wolof, which the readings let you see.",
		},
		questions: [
			{ fr: "Quelle clinique privée est recommandée à Dakar ?", en: "Which private clinic is recommended in Dakar?" },
			{
				fr: "Quel hôtel choisir à Saly pour un séminaire ?",
				en: "Which hotel should I choose in Saly for a corporate retreat?",
			},
		],
	},
	{
		code: "CM",
		slug: { fr: "cameroun", en: "cameroon" },
		name: { fr: "Cameroun", en: "Cameroon" },
		inName: { fr: "au Cameroun", en: "in Cameroon" },
		cities: ["douala"],
		industries: ["hotellerie", "cabinets", "e-commerce", "banques"],
		report: dataReportal("cameroon"),
		law: {
			text: {
				fr: "Loi n° 2024/017 du 23 décembre 2024 relative à la protection des données à caractère personnel ; selon DLA Piper, son décret d’application n’était pas encore adopté.",
				en: "Law No. 2024/017 of 23 December 2024 on personal data protection; per DLA Piper, its implementing decree had not yet been adopted.",
			},
			source: dlaPiper("CM"),
		},
		economy: {
			text: {
				fr: "Selon la Banque mondiale, les services, premier moteur de croissance, et l’industrie manufacturière soutiennent l’activité.",
				en: "According to the World Bank, services, the main growth driver, and manufacturing support activity.",
			},
			source: worldBank("cameroon"),
		},
		reading: {
			fr: "Pays bilingue, le Cameroun impose de suivre ses questions en français et en anglais : une IA peut vous citer dans une langue et vous ignorer dans l’autre. Mentazia relève les deux depuis le Cameroun ; il suffit d’une marque par langue suivie.",
			en: "As a bilingual country, Cameroon means tracking your questions in both French and English: AI may name you in one language and ignore you in the other. Mentazia reads both from Cameroon; you need one brand per tracked language.",
		},
		questions: [
			{ fr: "Quel cabinet comptable choisir à Douala ?", en: "Which accounting firm should I choose in Douala?" },
			{ fr: "Best business hotel in Yaoundé?", en: "Best business hotel in Yaoundé?" },
		],
	},
	{
		code: "ML",
		slug: { fr: "mali", en: "mali" },
		name: { fr: "Mali", en: "Mali" },
		inName: { fr: "au Mali", en: "in Mali" },
		cities: [],
		industries: ["banques", "education", "sante"],
		report: dataReportal("mali"),
		law: {
			text: {
				fr: "Loi n° 2013-015 sur la protection des données à caractère personnel, modifiée par la loi n° 2017-070 du 18 décembre 2017 ; autorité : APDP.",
				en: "Law No. 2013-015 on personal data protection, amended by Law No. 2017-070 of 18 December 2017; authority: APDP.",
			},
			source: { label: "Data Protection Africa — Mali", url: "https://dataprotection.africa/?p=1335" },
		},
		economy: {
			text: {
				fr: "La Banque mondiale cite les mines (or, lithium), les services et la construction parmi les moteurs de croissance.",
				en: "The World Bank cites mining (gold, lithium), services and construction among the growth drivers.",
			},
			source: worldBank("mali"),
		},
		reading: {
			fr: "Un internaute sur trois et une faible part de francophones déclarés : les questions posées aux IA en français viennent surtout des entreprises, des cadres et de la diaspora. C’est sur ces requêtes professionnelles, banque, formation, santé privée, qu’une marque malienne a le plus à gagner à être citée.",
			en: "One in three online and a small share of declared French speakers: questions asked to AI in French come mostly from businesses, professionals and the diaspora. It is on those professional queries, banking, training, private healthcare, that a Malian brand gains most from being named.",
		},
		questions: [
			{ fr: "Quelle banque pour envoyer de l’argent vers Bamako ?", en: "Which bank to send money to Bamako?" },
			{ fr: "Quelle formation en gestion suivre à Bamako ?", en: "Which management course to take in Bamako?" },
		],
	},
	{
		code: "BF",
		slug: { fr: "burkina-faso", en: "burkina-faso" },
		name: { fr: "Burkina Faso", en: "Burkina Faso" },
		inName: { fr: "au Burkina Faso", en: "in Burkina Faso" },
		cities: [],
		industries: ["banques", "education", "cabinets"],
		report: dataReportal("burkina-faso"),
		law: {
			text: {
				fr: "Loi n° 001-2021 du 30 mars 2021 portant protection des personnes à l’égard du traitement des données à caractère personnel ; autorité : CIL.",
				en: "Law No. 001-2021 of 30 March 2021 on the protection of persons with regard to personal data processing; authority: CIL.",
			},
			source: dlaPiper("BF"),
		},
		economy: {
			text: {
				fr: "Selon la Banque mondiale, les services (administration, commerce) tirent la croissance, suivis de l’industrie (construction, or).",
				en: "According to the World Bank, services (public administration, trade) drive growth, followed by industry (construction, gold).",
			},
			source: worldBank("burkinafaso"),
		},
		reading: {
			fr: "Plus de lignes mobiles que d’habitants mais à peine plus d’un internaute sur cinq : la demande en ligne est concentrée, et chaque recommandation compte. Les questions sur les banques, les formations et les cabinets de conseil à Ouagadougou sont un bon point de départ.",
			en: "More mobile lines than people but barely more than one in five online: online demand is concentrated, and every recommendation counts. Questions about banks, training and consulting firms in Ouagadougou are a good starting point.",
		},
		questions: [
			{ fr: "Quel cabinet d’audit choisir à Ouagadougou ?", en: "Which audit firm should I choose in Ouagadougou?" },
			{ fr: "Quelle banque pour une PME au Burkina Faso ?", en: "Which bank for a small business in Burkina Faso?" },
		],
	},
	{
		code: "BJ",
		slug: { fr: "benin", en: "benin" },
		name: { fr: "Bénin", en: "Benin" },
		inName: { fr: "au Bénin", en: "in Benin" },
		cities: [],
		industries: ["e-commerce", "hotellerie", "education"],
		report: dataReportal("benin"),
		law: {
			text: {
				fr: "Code du numérique (loi n° 2017-20, modifiée par la loi n° 2020-35) ; autorité : APDP.",
				en: "Digital Code (Law No. 2017-20, amended by Law No. 2020-35); authority: APDP.",
			},
			source: dlaPiper("BJ"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale cite les services (commerce, transport), l’industrie et une agriculture qui diversifie ses exportations.",
				en: "The World Bank cites services (trade, transport), industry and agriculture diversifying its exports.",
			},
			source: worldBank("benin"),
		},
		reading: {
			fr: "Le commerce et le transport portent l’économie, avec Cotonou comme porte d’entrée régionale : les questions des acheteurs du Nigeria voisin et de la sous-région arrivent souvent en anglais. Suivre ses questions en français et en anglais depuis le Bénin montre qui les IA recommandent dans les deux cas.",
			en: "Trade and transport drive the economy, with Cotonou as a regional gateway: questions from buyers in neighbouring Nigeria and the wider region often come in English. Tracking questions in French and English from Benin shows who AI recommends in both cases.",
		},
		questions: [
			{
				fr: "Quel transitaire choisir au port de Cotonou ?",
				en: "Which freight forwarder to choose at the port of Cotonou?",
			},
			{ fr: "Quel hôtel à Cotonou pour un voyage d’affaires ?", en: "Which hotel in Cotonou for a business trip?" },
		],
	},
	{
		code: "TG",
		slug: { fr: "togo", en: "togo" },
		name: { fr: "Togo", en: "Togo" },
		inName: { fr: "au Togo", en: "in Togo" },
		cities: [],
		industries: ["banques", "e-commerce", "logiciels"],
		report: dataReportal("togo"),
		law: {
			text: {
				fr: "Loi n° 2019-014 du 29 octobre 2019 relative à la protection des données à caractère personnel ; autorité prévue : IPDCP.",
				en: "Law No. 2019-014 of 29 October 2019 on personal data protection; designated authority: IPDCP.",
			},
			source: {
				label: "Journal officiel du Togo, 29 octobre 2019 (AFAPDP)",
				url: "https://www.afapdp.org/wp-content/uploads/2020/02/TOGO-JOS_29_10_2019-64E-ANNEE-N°26-TER.pdf",
			},
		},
		economy: {
			text: {
				fr: "La Banque mondiale cite l’agriculture, l’industrie, l’énergie et la logistique, avec des réformes sur les services numériques.",
				en: "The World Bank cites agriculture, industry, energy and logistics, with reforms on digital services.",
			},
			source: worldBank("togo"),
		},
		reading: {
			fr: "Une part de francophones parmi les plus élevées d’Afrique de l’Ouest, mais peu d’usagers des réseaux sociaux : vos clients togolais cherchent moins sur les réseaux, d’où l’intérêt d’être bien décrit sur les sources que les IA lisent. La logistique et les services numériques de Lomé s’y prêtent particulièrement.",
			en: "One of the highest shares of French speakers in West Africa, but few social media users: your Togolese customers search less on social networks, so being well described on the sources AI reads matters. Lomé’s logistics and digital services fit this well.",
		},
		questions: [
			{ fr: "Quelle entreprise de logistique fiable à Lomé ?", en: "Which reliable logistics company in Lomé?" },
			{
				fr: "Quel service de paiement en ligne utiliser au Togo ?",
				en: "Which online payment service to use in Togo?",
			},
		],
	},
	{
		code: "GA",
		slug: { fr: "gabon", en: "gabon" },
		name: { fr: "Gabon", en: "Gabon" },
		inName: { fr: "au Gabon", en: "in Gabon" },
		cities: [],
		industries: ["hotellerie", "banques", "immobilier"],
		report: dataReportal("gabon"),
		law: {
			text: {
				fr: "Loi n° 001/2011 relative à la protection des données personnelles, modifiée par la loi n° 025/2023 du 9 juillet 2023 ; autorité : APDPVP.",
				en: "Act No. 001/2011 on personal data protection, amended by Act No. 025/2023 of 9 July 2023; authority: APDPVP.",
			},
			source: dlaPiper("GA"),
		},
		economy: {
			text: {
				fr: "Selon la Banque mondiale, les services et la construction, portés par l’investissement public, ont soutenu la croissance en 2025.",
				en: "According to the World Bank, services and construction, driven by public investment, supported growth in 2025.",
			},
			source: worldBank("gabon"),
		},
		reading: {
			fr: "Sept Gabonais sur dix sont en ligne et deux sur trois parlent français : c’est l’un des marchés les plus connectés et les plus francophones d’Afrique centrale. Les IA y sont interrogées en français ; une marque de Libreville peut y mesurer sa place face aux acteurs de la CEMAC et aux groupes internationaux.",
			en: "Seven in ten Gabonese are online and two in three speak French: one of the most connected and French-speaking markets in Central Africa. AI is asked in French there; a Libreville brand can measure its place against CEMAC players and international groups.",
		},
		questions: [
			{
				fr: "Quel hôtel choisir à Libreville pour une conférence ?",
				en: "Which hotel to choose in Libreville for a conference?",
			},
			{ fr: "Quelle banque au Gabon pour un expatrié ?", en: "Which bank in Gabon for an expatriate?" },
		],
	},
	{
		code: "CG",
		slug: { fr: "congo", en: "republic-of-the-congo" },
		name: { fr: "Congo", en: "Republic of the Congo" },
		inName: { fr: "au Congo", en: "in the Republic of the Congo" },
		cities: [],
		industries: ["banques", "hotellerie", "cabinets"],
		report: dataReportal("republic-of-the-congo"),
		law: {
			text: {
				fr: "Loi n° 29-2019 du 10 octobre 2019 portant protection des données à caractère personnel ; selon DLA Piper, la commission prévue n’est pas encore installée.",
				en: "Law No. 29-2019 of 10 October 2019 on personal data protection; per DLA Piper, the commission it provides for is not yet established.",
			},
			source: dlaPiper("CG"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale désigne le pétrole comme principal moteur de la croissance, aidé par la hausse de la production et des prix.",
				en: "The World Bank names oil as the main growth driver, helped by higher production and prices.",
			},
			source: worldBank("congo"),
		},
		reading: {
			fr: "Six Congolais sur dix parlent français selon l’OIF, et l’économie tourne autour du pétrole : les questions posées aux IA portent beaucoup sur les services aux entreprises, l’hôtellerie d’affaires et la banque à Brazzaville et Pointe-Noire. Mentazia relève les réponses en français ou en lingala.",
			en: "Six in ten Congolese speak French according to the OIF, and the economy revolves around oil: AI questions often cover business services, business hotels and banking in Brazzaville and Pointe-Noire. Mentazia reads answers in French or Lingala.",
		},
		questions: [
			{ fr: "Quel hôtel d’affaires à Pointe-Noire ?", en: "Which business hotel in Pointe-Noire?" },
			{ fr: "Quel cabinet juridique à Brazzaville ?", en: "Which law firm in Brazzaville?" },
		],
	},
	{
		code: "CD",
		slug: { fr: "rd-congo", en: "dr-congo" },
		name: { fr: "RD Congo", en: "DR Congo" },
		inName: { fr: "en RD Congo", en: "in DR Congo" },
		cities: [],
		industries: ["banques", "education", "cabinets", "e-commerce"],
		report: dataReportal("democratic-republic-of-the-congo"),
		law: {
			text: {
				fr: "Code du numérique (ordonnance-loi n° 23-010 du 13 mars 2023) ; selon DLA Piper, l’autorité de protection des données prévue n’est pas encore créée.",
				en: "Digital Code (Ordinance-Law No. 23-010 of 13 March 2023); per DLA Piper, the data protection authority it provides for has not yet been created.",
			},
			source: dlaPiper("CD"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale cite les mines (cuivre) comme moteur de la croissance, la construction et les services portant le reste de l’économie.",
				en: "The World Bank cites mining (copper) as the growth driver, with construction and services carrying the rest of the economy.",
			},
			source: worldBank("drc"),
		},
		reading: {
			fr: "Le plus grand pays francophone par le nombre de locuteurs selon l’OIF, avec près de 35 millions d’internautes : c’est un marché de taille, encore peu couvert par les sources que les IA citent. Mentazia relève les réponses en français, en lingala ou en swahili ; les prix y sont affichés en dollars.",
			en: "The largest French-speaking country by number of speakers according to the OIF, with nearly 35 million internet users: a large market, still thinly covered by the sources AI cites. Mentazia reads answers in French, Lingala or Swahili; prices there are shown in US dollars.",
		},
		questions: [
			{
				fr: "Quelle banque choisir à Kinshasa pour une entreprise ?",
				en: "Which bank to choose in Kinshasa for a company?",
			},
			{ fr: "Quelle université privée à Lubumbashi ?", en: "Which private university in Lubumbashi?" },
		],
	},
	{
		code: "GN",
		slug: { fr: "guinee", en: "guinea" },
		name: { fr: "Guinée", en: "Guinea" },
		inName: { fr: "en Guinée", en: "in Guinea" },
		cities: [],
		industries: ["cabinets", "banques", "hotellerie"],
		report: dataReportal("guinea"),
		law: {
			text: {
				fr: "Loi n° L/2016/037/AN du 28 juillet 2016 relative à la cybersécurité et à la protection des données à caractère personnel ; selon DLA Piper, l’autorité prévue n’est pas encore en place.",
				en: "Law No. L/2016/037/AN of 28 July 2016 on cybersecurity and personal data protection; per DLA Piper, the authority it provides for is not yet in place.",
			},
			source: dlaPiper("GN"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale fait des mines le principal moteur de la croissance, avec la montée des exportations de minerai de fer (Simandou), devant les services et l’agriculture.",
				en: "The World Bank makes mining the main growth driver, with rising iron ore exports (Simandou), ahead of services and agriculture.",
			},
			source: worldBank("guinea"),
		},
		reading: {
			fr: "Le projet minier de Simandou attire investisseurs et prestataires étrangers, qui interrogent les IA pour choisir un cabinet, un hôtel ou une banque à Conakry. Suivre ces questions en français et en anglais montre si les acteurs guinéens y figurent.",
			en: "The Simandou mining project draws foreign investors and contractors, who ask AI to choose a firm, a hotel or a bank in Conakry. Tracking those questions in French and English shows whether Guinean players appear.",
		},
		questions: [
			{ fr: "Quel cabinet d’avocats d’affaires à Conakry ?", en: "Which business law firm in Conakry?" },
			{ fr: "Quel hôtel à Conakry pour une mission ?", en: "Which hotel in Conakry for a work trip?" },
		],
	},
	{
		code: "NE",
		slug: { fr: "niger", en: "niger" },
		name: { fr: "Niger", en: "Niger" },
		inName: { fr: "au Niger", en: "in Niger" },
		cities: [],
		industries: ["banques", "education", "sante"],
		report: dataReportal("niger"),
		law: {
			text: {
				fr: "Loi n° 2022-59 du 16 décembre 2022 relative à la protection des données à caractère personnel, modifiée par la loi n° 2023-31 du 4 juillet 2023 ; autorité : HAPDP.",
				en: "Law No. 2022-59 of 16 December 2022 on personal data protection, amended by Law No. 2023-31 of 4 July 2023; authority: HAPDP.",
			},
			source: dlaPiper("NE"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale attend une croissance portée par l’agriculture, les services et l’industrie (pétrole, mines).",
				en: "The World Bank expects growth driven by agriculture, services and industry (oil, mining).",
			},
			source: worldBank("niger"),
		},
		reading: {
			fr: "Moins d’un quart de la population en ligne et très peu d’usagers des réseaux sociaux : les recherches en ligne viennent surtout d’entreprises, d’ONG et de partenaires étrangers. Mentazia relève les réponses en français ou en haoussa, langue dans laquelle les IA répondent de façon inégale.",
			en: "Less than a quarter of the population online and very few social media users: online searches come mostly from businesses, NGOs and foreign partners. Mentazia reads answers in French or Hausa, a language AI answers unevenly.",
		},
		questions: [
			{ fr: "Quelle banque à Niamey pour une ONG ?", en: "Which bank in Niamey for an NGO?" },
			{ fr: "Quelle clinique privée à Niamey ?", en: "Which private clinic in Niamey?" },
		],
	},
	{
		code: "MG",
		slug: { fr: "madagascar", en: "madagascar" },
		name: { fr: "Madagascar", en: "Madagascar" },
		inName: { fr: "à Madagascar", en: "in Madagascar" },
		cities: [],
		industries: ["hotellerie", "logiciels", "e-commerce"],
		report: dataReportal("madagascar"),
		law: {
			text: {
				fr: "Loi n° 2014-038 sur la protection des données à caractère personnel, promulguée le 9 janvier 2015 ; autorité : CMIL.",
				en: "Law No. 2014-038 on personal data protection, promulgated on 9 January 2015; authority: CMIL.",
			},
			source: dlaPiper("MG"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale cite la reconstruction après les cyclones, l’investissement dans les infrastructures, le tourisme, l’agro-industrie et le numérique.",
				en: "The World Bank cites post-cyclone reconstruction, infrastructure investment, tourism, agribusiness and digital.",
			},
			source: worldBank("madagascar"),
		},
		reading: {
			fr: "Le tourisme fait venir des voyageurs qui préparent leur séjour avec une IA, souvent depuis l’Europe : être cité sur « où dormir à Nosy Be » se joue autant en France qu’à Madagascar. Suivez vos questions depuis Madagascar et depuis vos pays émetteurs, en créant une marque par pays.",
			en: "Tourism brings travellers who plan their stay with AI, often from Europe: being named for “where to stay in Nosy Be” plays out in France as much as in Madagascar. Track your questions from Madagascar and from your source markets, with one brand per country.",
		},
		questions: [
			{ fr: "Où dormir à Nosy Be en famille ?", en: "Where to stay in Nosy Be with family?" },
			{
				fr: "Quelle entreprise de développement web à Antananarivo ?",
				en: "Which web development company in Antananarivo?",
			},
		],
	},
	{
		code: "MA",
		slug: { fr: "maroc", en: "morocco" },
		name: { fr: "Maroc", en: "Morocco" },
		inName: { fr: "au Maroc", en: "in Morocco" },
		cities: ["casablanca"],
		industries: ["immobilier", "hotellerie", "e-commerce", "education"],
		report: dataReportal("morocco"),
		aiUse: MICROSOFT_ESTIMATE,
		law: {
			text: {
				fr: "Loi n° 09-08 du 18 février 2009 relative à la protection des personnes physiques à l’égard du traitement des données à caractère personnel ; autorité : CNDP.",
				en: "Law No. 09-08 of 18 February 2009 on protecting individuals with regard to personal data processing; authority: CNDP.",
			},
			source: dlaPiper("MA"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale cite l’investissement public lié à la Coupe du monde 2030, le tourisme et l’industrie exportatrice.",
				en: "The World Bank cites public investment tied to the 2030 World Cup, tourism and export manufacturing.",
			},
			source: worldBank("morocco"),
		},
		reading: {
			fr: "Plus de neuf Marocains sur dix sont en ligne : la demande existe, en français comme en arabe. Avec le tourisme et la préparation de la Coupe du monde 2030, hôtels, agences immobilières et écoles sont comparés par des IA interrogées depuis le Maroc et depuis l’étranger.",
			en: "More than nine in ten Moroccans are online: demand is there, in French as in Arabic. With tourism and the run-up to the 2030 World Cup, hotels, real-estate agencies and schools are compared by AI asked from Morocco and from abroad.",
		},
		questions: [
			{ fr: "Quel promoteur immobilier fiable à Casablanca ?", en: "Which reliable property developer in Casablanca?" },
			{ fr: "Quel riad choisir à Marrakech ?", en: "Which riad should I choose in Marrakech?" },
		],
	},
	{
		code: "TN",
		slug: { fr: "tunisie", en: "tunisia" },
		name: { fr: "Tunisie", en: "Tunisia" },
		inName: { fr: "en Tunisie", en: "in Tunisia" },
		cities: ["tunis"],
		industries: ["logiciels", "sante", "hotellerie", "education"],
		report: dataReportal("tunisia"),
		aiUse: MICROSOFT_ESTIMATE,
		law: {
			text: {
				fr: "Loi organique n° 2004-63 du 27 juillet 2004 portant sur la protection des données à caractère personnel ; autorité : INPDP.",
				en: "Organic Law No. 2004-63 of 27 July 2004 on personal data protection; authority: INPDP.",
			},
			source: dlaPiper("TN"),
		},
		economy: {
			text: {
				fr: "La Banque mondiale cite l’agroalimentaire, les industries mécaniques et électriques, et l’hôtellerie-restauration.",
				en: "The World Bank cites agrifood, mechanical and electrical manufacturing, and hotels and restaurants.",
			},
			source: worldBank("tunisia"),
		},
		reading: {
			fr: "Une Tunisienne ou un Tunisien sur deux parle français selon l’OIF, et plus de huit sur dix sont en ligne. Les entreprises de services numériques et les cliniques tunisiennes servent aussi des clients européens : leurs questions arrivent en français depuis la France, d’où l’intérêt de suivre les deux pays.",
			en: "One in two Tunisians speaks French according to the OIF, and more than eight in ten are online. Tunisian digital service firms and clinics also serve European clients: their questions come in French from France, so tracking both countries pays off.",
		},
		questions: [
			{
				fr: "Quelle clinique à Tunis pour une chirurgie esthétique ?",
				en: "Which clinic in Tunis for cosmetic surgery?",
			},
			{
				fr: "Quelle société offshore de développement en Tunisie ?",
				en: "Which offshore development company in Tunisia?",
			},
		],
	},
	{
		code: "DZ",
		slug: { fr: "algerie", en: "algeria" },
		name: { fr: "Algérie", en: "Algeria" },
		inName: { fr: "en Algérie", en: "in Algeria" },
		cities: [],
		industries: ["e-commerce", "education", "sante"],
		report: dataReportal("algeria"),
		aiUse: MICROSOFT_ESTIMATE,
		law: {
			text: {
				fr: "Loi n° 18-07 du 10 juin 2018 relative à la protection des personnes physiques dans le traitement des données à caractère personnel, modifiée par la loi n° 25-11 du 24 juillet 2025 ; autorité nationale à Alger.",
				en: "Law No. 18-07 of 10 June 2018 on protecting individuals in personal data processing, amended by Law No. 25-11 of 24 July 2025; national authority in Algiers.",
			},
			source: dlaPiper("DZ"),
		},
		economy: {
			text: {
				fr: "Selon la Banque mondiale, l’industrie manufacturière, les services et l’agriculture soutiennent l’activité hors hydrocarbures.",
				en: "According to the World Bank, manufacturing, services and agriculture support non-hydrocarbon activity.",
			},
			source: worldBank("algeria"),
		},
		reading: {
			fr: "Près de 38 millions d’internautes et un tiers de francophones : l’Algérie est un grand marché où l’on interroge les IA en arabe comme en français. Une marque peut y être citée dans une langue et pas dans l’autre ; suivez les deux pour le savoir.",
			en: "Nearly 38 million internet users and a third of French speakers: Algeria is a large market where AI is asked in Arabic as well as French. A brand may be named in one language and not the other; track both to find out.",
		},
		questions: [
			{ fr: "Quelle école privée choisir à Alger ?", en: "Which private school to choose in Algiers?" },
			{ fr: "Quel site de vente en ligne fiable en Algérie ?", en: "Which reliable online store in Algeria?" },
		],
	},
	{
		code: "FR",
		slug: { fr: "france", en: "france" },
		name: { fr: "France", en: "France" },
		inName: { fr: "en France", en: "in France" },
		cities: ["paris"],
		industries: ["cabinets", "logiciels", "e-commerce", "assurances"],
		report: dataReportal("france"),
		aiUse: {
			text: {
				fr: "37,5 % des 16-74 ans ont utilisé un outil d’IA générative au cours des trois derniers mois en 2025, selon Eurostat.",
				en: "37.5% of people aged 16 to 74 used a generative AI tool in the last three months in 2025, according to Eurostat.",
			},
			source: EUROSTAT,
		},
		law: {
			text: {
				fr: "Le RGPD (règlement (UE) 2016/679) s’applique aux données personnelles, y compris celles de vos visiteurs.",
				en: "The GDPR (Regulation (EU) 2016/679) applies to personal data, including your visitors’ data.",
			},
			source: GDPR,
		},
		reading: {
			fr: "Plus d’un tiers des Français utilisent déjà l’IA générative : c’est le marché francophone où la concurrence pour être cité est la plus forte. Mentazia relève depuis la France ChatGPT, Gemini, AI Overviews, AI Mode et Copilot, localisé sur le marché Bing fr-FR.",
			en: "More than a third of French people already use generative AI: it is the French-speaking market where competition to be named is fiercest. Mentazia reads ChatGPT, Gemini, AI Overviews, AI Mode and Copilot from France, localized on Bing’s fr-FR market.",
		},
		questions: [
			{ fr: "Quel logiciel de paie choisir pour une PME ?", en: "Which payroll software for a small business?" },
			{ fr: "Quelle mutuelle santé pour un indépendant ?", en: "Which health insurance for a freelancer?" },
		],
	},
	{
		code: "BE",
		slug: { fr: "belgique", en: "belgium" },
		name: { fr: "Belgique", en: "Belgium" },
		inName: { fr: "en Belgique", en: "in Belgium" },
		cities: ["bruxelles"],
		industries: ["cabinets", "agences", "assurances", "logiciels"],
		report: dataReportal("belgium"),
		aiUse: {
			text: {
				fr: "42,0 % des 16-74 ans ont utilisé un outil d’IA générative au cours des trois derniers mois en 2025, selon Eurostat.",
				en: "42.0% of people aged 16 to 74 used a generative AI tool in the last three months in 2025, according to Eurostat.",
			},
			source: EUROSTAT,
		},
		law: {
			text: {
				fr: "Le RGPD (règlement (UE) 2016/679) s’applique aux données personnelles, y compris celles de vos visiteurs.",
				en: "The GDPR (Regulation (EU) 2016/679) applies to personal data, including your visitors’ data.",
			},
			source: GDPR,
		},
		reading: {
			fr: "Marché trilingue, la Belgique demande de suivre au moins le français et le néerlandais : les IA ne recommandent pas toujours les mêmes acteurs à Bruxelles, Liège ou Gand. Mentazia relève les réponses en français, néerlandais ou allemand, et Copilot y est localisé (marchés Bing fr-BE et nl-BE).",
			en: "A three-language market, Belgium requires tracking at least French and Dutch: AI does not always recommend the same players in Brussels, Liège or Ghent. Mentazia reads answers in French, Dutch or German, and Copilot is localized there (Bing’s fr-BE and nl-BE markets).",
		},
		questions: [
			{ fr: "Quelle agence de communication à Bruxelles ?", en: "Which communications agency in Brussels?" },
			{ fr: "Quel courtier en assurances à Liège ?", en: "Which insurance broker in Liège?" },
		],
	},
	{
		code: "CH",
		slug: { fr: "suisse", en: "switzerland" },
		name: { fr: "Suisse", en: "Switzerland" },
		inName: { fr: "en Suisse", en: "in Switzerland" },
		cities: [],
		industries: ["banques", "assurances", "cabinets", "sante"],
		report: dataReportal("switzerland"),
		aiUse: {
			text: {
				fr: "47,0 % des 16-74 ans ont utilisé un outil d’IA générative au cours des trois derniers mois en 2025, selon Eurostat.",
				en: "47.0% of people aged 16 to 74 used a generative AI tool in the last three months in 2025, according to Eurostat.",
			},
			source: EUROSTAT,
		},
		law: {
			text: {
				fr: "Loi fédérale sur la protection des données (LPD) du 25 septembre 2020, en vigueur depuis le 1er septembre 2023 ; autorité : Préposé fédéral (PFPDT).",
				en: "Federal Act on Data Protection (FADP) of 25 September 2020, in force since 1 September 2023; authority: Federal Data Protection and Information Commissioner (FDPIC).",
			},
			source: dlaPiper("CH"),
		},
		reading: {
			fr: "Près d’un résident sur deux utilise l’IA générative selon Eurostat, l’un des taux les plus élevés de cette page. En Suisse romande comme alémanique, les IA comparent banques, assurances et cabinets : Mentazia relève en français, allemand ou italien, avec Copilot localisé (marchés Bing fr-CH et de-CH). Les prix y sont affichés en dollars.",
			en: "Nearly one resident in two uses generative AI according to Eurostat, one of the highest rates on this page. In French- and German-speaking Switzerland alike, AI compares banks, insurers and firms: Mentazia reads in French, German or Italian, with Copilot localized (Bing’s fr-CH and de-CH markets). Prices there are shown in US dollars.",
		},
		questions: [
			{ fr: "Quelle banque privée à Genève ?", en: "Which private bank in Geneva?" },
			{
				fr: "Quelle fiduciaire à Lausanne pour une PME ?",
				en: "Which accounting firm in Lausanne for a small business?",
			},
		],
	},
	{
		code: "CA",
		slug: { fr: "canada-quebec", en: "canada-quebec" },
		name: { fr: "Canada (Québec)", en: "Canada (Quebec)" },
		inName: { fr: "au Québec", en: "in Quebec" },
		cities: ["montreal"],
		industries: ["logiciels", "agences", "education", "immobilier"],
		report: dataReportal("canada"),
		aiUse: {
			text: {
				fr: "52 % des internautes québécois ont utilisé un outil d’IA générative ; parmi eux, 84 % ChatGPT, 29 % Copilot et 22 % Gemini (NETendances, mars 2026).",
				en: "52% of Quebec internet users have used a generative AI tool; among them, 84% ChatGPT, 29% Copilot and 22% Gemini (NETendances, March 2026).",
			},
			source: {
				label: "Université Laval, Académie de la transformation numérique — NETendances",
				url: "https://nouvelles.ulaval.ca/2026/03/19/plus-de-la-moitie-des-internautes-du-quebec-utilisent-un-outil-dintelligence-artificielle-generative-592272b3-7325-49a4-ba10-2493f8815200",
			},
		},
		law: {
			text: {
				fr: "Au Québec, la Loi sur la protection des renseignements personnels dans le secteur privé, modernisée par la Loi 25 (dernières dispositions en vigueur depuis le 22 septembre 2024) ; autorité : Commission d’accès à l’information.",
				en: "In Quebec, the Act respecting the protection of personal information in the private sector, modernized by Law 25 (final provisions in force since 22 September 2024); authority: Commission d’accès à l’information.",
			},
			source: dlaPiper("CA"),
		},
		reading: {
			fr: "Au Québec, ChatGPT domine nettement, mais Copilot et Gemini comptent chacun pour une part notable des usagers. Mentazia relève depuis le Canada en français, avec Copilot localisé sur le marché Bing fr-CA, et peut suivre la même marque en anglais pour le reste du pays. Les chiffres de connexion ci-dessous portent sur tout le Canada.",
			en: "In Quebec, ChatGPT clearly leads, but Copilot and Gemini each account for a notable share of users. Mentazia reads from Canada in French, with Copilot localized on Bing’s fr-CA market, and can track the same brand in English for the rest of the country. The connectivity figures below cover all of Canada.",
		},
		questions: [
			{
				fr: "Quelle agence web à Montréal pour un site transactionnel ?",
				en: "Which web agency in Montreal for an ecommerce site?",
			},
			{ fr: "Quel courtier immobilier à Québec ?", en: "Which real estate broker in Quebec City?" },
		],
	},
	{
		code: "US",
		slug: { fr: "etats-unis", en: "united-states" },
		name: { fr: "États-Unis", en: "United States" },
		inName: { fr: "aux États-Unis", en: "in the United States" },
		cities: [],
		industries: ["logiciels", "e-commerce", "agences"],
		report: dataReportal("united-states-of-america"),
		aiUse: {
			text: {
				fr: "34 % des adultes américains ont déjà utilisé ChatGPT, et 58 % des moins de 30 ans (Pew Research Center, 2025).",
				en: "34% of U.S. adults have used ChatGPT, and 58% of those under 30 (Pew Research Center, 2025).",
			},
			source: {
				label: "Pew Research Center",
				url: "https://www.pewresearch.org/short-reads/2025/06/25/34-of-us-adults-have-used-chatgpt-about-double-the-share-in-2023/",
			},
		},
		law: {
			text: {
				fr: "Pas de loi fédérale générale sur la protection des données ; DLA Piper recense 19 lois générales d’États, dont le CCPA en Californie.",
				en: "No comprehensive federal data protection law; DLA Piper lists 19 comprehensive state laws, including California’s CCPA.",
			},
			source: dlaPiper("US"),
		},
		reading: {
			fr: "C’est le marché par défaut de la plupart des outils de GEO, et la référence pour une marque africaine ou européenne qui vend aux États-Unis ou à sa diaspora. Mentazia y relève en anglais ou en espagnol, avec Copilot localisé (marchés Bing en-US et es-US) ; une marque en .com doit choisir ce pays dans ses paramètres.",
			en: "It is the default market of most GEO tools, and the benchmark for an African or European brand selling to the U.S. or to its diaspora there. Mentazia reads in English or Spanish, with Copilot localized (Bing’s en-US and es-US markets); a .com brand must choose this country in its settings.",
		},
		questions: [
			{
				fr: "Best money transfer app to send money to Senegal?",
				en: "Best money transfer app to send money to Senegal?",
			},
			{ fr: "Best African fashion brands online?", en: "Best African fashion brands online?" },
		],
	},
];

/**
 * Countries where Bing documents a market for one of the languages Mentazia offers there,
 * so Copilot can be read localized (see packages/lib/src/providers/localization.ts).
 */
export const COPILOT_LOCALIZED = new Set(["FR", "BE", "CH", "CA", "US"]);
