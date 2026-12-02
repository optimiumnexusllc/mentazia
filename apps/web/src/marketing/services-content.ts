/**
 * Text of the "How it works" and "GEO services" pages, in both languages,
 * kept apart from the layout so the structured data and llms.txt reuse it.
 */

import type { Faq } from "./content";
import type { Localized } from "./paths";

// ── How it works ───────────────────────────────────────────────────────────

export const HOW_TITLE: Localized = {
	fr: "Comment Mentazia vous fait recommander par les IA",
	en: "How Mentazia gets you recommended by AI",
};

export const HOW_INTRO: Localized = {
	fr: "Aucune entreprise ne peut payer ChatGPT ou Gemini pour être citée en premier. Les IA recommandent les marques qu’elles trouvent dans des sources fiables et sur des sites qu’elles savent lire. Mentazia mesure votre place chaque jour, montre pourquoi vos concurrents passent devant, vous dit quoi faire, applique une partie des corrections et vérifie que chaque action fonctionne.",
	en: "No company can pay ChatGPT or Gemini to be named first. AI recommends the brands it finds in trusted sources and on sites it can read. Mentazia measures your position every day, shows why competitors get ahead, tells you what to do, applies part of the fixes and checks that every action works.",
};

export const AI_SIGNALS: { title: Localized; text: Localized }[] = [
	{
		title: { fr: "Un site que les IA peuvent lire", en: "A site AI can read" },
		text: {
			fr: "Si votre robots.txt bloque leurs robots, si vos pages ne s’affichent qu’avec JavaScript ou si rien ne décrit votre entreprise de façon structurée, les IA vous ignorent, même avec un excellent contenu.",
			en: "If your robots.txt blocks their crawlers, if your pages only render with JavaScript, or if nothing describes your company in a structured way, AI ignores you, even with excellent content.",
		},
	},
	{
		title: { fr: "Des sources qui parlent de vous", en: "Sources that talk about you" },
		text: {
			fr: "Pour répondre, les IA lisent la presse, les comparateurs, les annuaires, les sites d’avis, Wikipédia et les forums. Une marque absente de ces sources est rarement recommandée.",
			en: "To answer, AI reads the press, comparison sites, directories, review sites, Wikipedia and forums. A brand missing from these sources is rarely recommended.",
		},
	},
	{
		title: { fr: "Des pages qui répondent aux vraies questions", en: "Pages that answer real questions" },
		text: {
			fr: "« Quelle est la meilleure banque pour une PME à Abidjan ? » Une IA cite la page qui répond clairement à cette question, avec des faits précis : tarifs, conditions, zones, preuves.",
			en: "“Which bank is best for a small business in Abidjan?” AI cites the page that answers this clearly, with precise facts: prices, terms, areas, proof.",
		},
	},
	{
		title: { fr: "Des informations cohérentes partout", en: "Consistent information everywhere" },
		text: {
			fr: "Adresse, offres, dirigeants, chiffres : quand votre site, vos fiches et la presse se contredisent, les IA hésitent, ou répètent l’erreur.",
			en: "Address, offers, executives, figures: when your site, your listings and the press disagree, AI hesitates, or repeats the mistake.",
		},
	},
];

export interface HowStep {
	id: string;
	title: Localized;
	when: Localized;
	summary: Localized;
	mentazia: Localized[];
	you: Localized[];
}

export const HOW_STEPS: HowStep[] = [
	{
		id: "setup",
		title: { fr: "Mise en place", en: "Setup" },
		when: { fr: "Le premier jour, 10 minutes", en: "Day one, 10 minutes" },
		summary: {
			fr: "Vous indiquez votre marque, votre site et vos concurrents. Mentazia vous propose les questions que vos clients posent aux IA, dans votre secteur et votre ville.",
			en: "You enter your brand, your site and your competitors. Mentazia proposes the questions your customers ask AI, for your industry and your city.",
		},
		mentazia: [
			{
				fr: "Packs de 10 questions prêtes pour 10 secteurs, en français et en anglais, adaptées à votre ville",
				en: "Packs of 10 ready questions for 10 industries, in French and English, tailored to your city",
			},
			{
				fr: "Audit technique de votre site en moins d’une minute",
				en: "Technical audit of your site in under a minute",
			},
		],
		you: [
			{
				fr: "Choisir les questions qui comptent pour votre chiffre d’affaires",
				en: "Pick the questions that matter for your revenue",
			},
			{ fr: "Ajouter vos vrais concurrents", en: "Add your real competitors" },
		],
	},
	{
		id: "measure",
		title: { fr: "Mesure quotidienne", en: "Daily measurement" },
		when: { fr: "Chaque jour, automatiquement", en: "Every day, automatically" },
		summary: {
			fr: "Mentazia pose vos questions plusieurs fois par jour aux principales IA (ChatGPT, Gemini, Claude, Perplexity, Google AI, Copilot et d’autres) et enregistre chaque réponse.",
			en: "Mentazia asks your questions several times a day to the main AI assistants (ChatGPT, Gemini, Claude, Perplexity, Google AI, Copilot and others) and records every answer.",
		},
		mentazia: [
			{
				fr: "Visibilité : dans combien de réponses vous êtes cité",
				en: "Visibility: in how many answers you are named",
			},
			{
				fr: "Part de voix face à chaque concurrent, et position dans les réponses",
				en: "Share of voice against each competitor, and position in answers",
			},
			{
				fr: "Ton employé et extraits exacts, pour repérer les erreurs",
				en: "Tone used and exact quotes, to spot mistakes",
			},
		],
		you: [{ fr: "Rien : lire le bilan du lundi suffit", en: "Nothing: reading the Monday summary is enough" }],
	},
	{
		id: "diagnose",
		title: { fr: "Diagnostic", en: "Diagnosis" },
		when: { fr: "Dès les premiers jours de suivi", en: "From the first days of tracking" },
		summary: {
			fr: "Mentazia montre pourquoi vous n’êtes pas en tête : quels sites les IA lisent pour répondre, où vos concurrents sont présents et pas vous, et ce qui bloque sur votre site.",
			en: "Mentazia shows why you are not on top: which sites AI reads to answer, where competitors are present and you are not, and what blocks your site.",
		},
		mentazia: [
			{ fr: "Les sources citées par les IA, avec les pages exactes", en: "The sources AI cites, with the exact pages" },
			{
				fr: "Les opportunités : les questions où vous êtes absent, classées par impact",
				en: "Opportunities: questions where you are missing, ranked by impact",
			},
			{
				fr: "Les points techniques à corriger, avec les fichiers corrigés",
				en: "The technical points to fix, with the fixed files",
			},
		],
		you: [{ fr: "Choisir les priorités avec votre équipe", en: "Pick priorities with your team" }],
	},
	{
		id: "act",
		title: { fr: "Action", en: "Action" },
		when: { fr: "Semaines 1 à 12", en: "Weeks 1 to 12" },
		summary: {
			fr: "Une partie se fait en un clic, le reste demande du contenu et des relations. Vous le faites vous-même, ou vous le confiez à notre équipe d’accompagnement.",
			en: "Part of it takes one click; the rest needs content and outreach. You do it yourself, or you hand it to our services team.",
		},
		mentazia: [
			{
				fr: "Fichiers robots.txt, llms.txt et données structurées prêts à copier",
				en: "robots.txt, llms.txt and structured data files ready to copy",
			},
			{
				fr: "Extension WordPress qui les applique automatiquement",
				en: "WordPress plugin that applies them automatically",
			},
			{
				fr: "La liste précise des sites où être présent et des pages à créer",
				en: "The exact list of sites to be on and pages to create",
			},
		],
		you: [
			{
				fr: "Publier les pages qui répondent aux questions (FAQ, comparatifs, offres)",
				en: "Publish pages that answer the questions (FAQs, comparisons, offers)",
			},
			{
				fr: "Obtenir des articles, des fiches et des avis sur les sites cités",
				en: "Get articles, listings and reviews on the cited sites",
			},
			{ fr: "Corriger à la source les informations fausses", en: "Fix false information at its source" },
		],
	},
	{
		id: "verify",
		title: { fr: "Vérification", en: "Verification" },
		when: { fr: "Chaque semaine", en: "Every week" },
		summary: {
			fr: "Mentazia mesure l’effet de chaque action. Vous voyez votre visibilité monter, ou vous êtes alerté dès qu’un concurrent passe devant.",
			en: "Mentazia measures the effect of every action. You see your visibility rise, or you are alerted as soon as a competitor gets ahead.",
		},
		mentazia: [
			{ fr: "Bilan e-mail chaque lundi avec alertes", en: "Email summary every Monday with alerts" },
			{
				fr: "Trafic IA : les robots qui lisent votre site et les visiteurs envoyés par les IA",
				en: "AI traffic: the crawlers reading your site and the visitors AI sends",
			},
			{ fr: "Rapport PDF à vos couleurs et badge GEO vérifié", en: "PDF report in your colors and verified GEO badge" },
		],
		you: [{ fr: "Ajuster les priorités du mois suivant", en: "Adjust next month’s priorities" }],
	},
];

export const HOW_TIMELINE: { when: Localized; what: Localized }[] = [
	{
		when: { fr: "Jour 1", en: "Day 1" },
		what: {
			fr: "Premières mesures, audit technique et liste des corrections.",
			en: "First measurements, technical audit and list of fixes.",
		},
	},
	{
		when: { fr: "Semaines 1 à 4", en: "Weeks 1 to 4" },
		what: {
			fr: "Corrections techniques en ligne. Les IA qui cherchent sur le web au moment de répondre (Perplexity, ChatGPT avec recherche) relisent souvent les sites en quelques jours.",
			en: "Technical fixes live. AI that searches the web when answering (Perplexity, ChatGPT with search) often rereads sites within days.",
		},
	},
	{
		when: { fr: "Mois 2 à 3", en: "Months 2 to 3" },
		what: {
			fr: "Nouvelles pages publiées, présence sur les premières sources citées. C’est en général là que la part de voix commence à bouger.",
			en: "New pages published, presence on the first cited sources. This is usually when share of voice starts to move.",
		},
	},
	{
		when: { fr: "Mois 3 à 6 et au-delà", en: "Months 3 to 6 and beyond" },
		what: {
			fr: "Effet cumulé : presse, avis, cohérence des informations. Les nouvelles versions des modèles d’IA intègrent votre marque dans leurs connaissances.",
			en: "Compound effect: press, reviews, consistent information. New AI model versions build your brand into what they know.",
		},
	},
];

export const HOW_FAQ: Faq[] = [
	{
		q: { fr: "Faut-il encore faire du SEO ?", en: "Do I still need SEO?" },
		a: {
			fr: "Oui : pas de GEO sans SEO. Google AI Overviews s’appuie sur l’index de Google, et ChatGPT largement sur celui de Bing. Une page absente de ces index a peu de chances d’être citée. Mentazia vérifie donc l’indexation réelle de vos pages, vos positions, la vitesse et la technique. Mais être premier sur Google ne suffit pas : les IA citent aussi d’autres sources, et c’est ce que Mentazia mesure en plus.",
			en: "Yes: no GEO without SEO. Google AI Overviews relies on Google’s index, and ChatGPT largely on Bing’s. A page missing from these indexes is unlikely to be cited. So Mentazia checks your pages’ real indexing, your positions, speed and technical health. But ranking first on Google is not enough: AI also cites other sources, and that is what Mentazia measures on top.",
		},
	},
	{
		q: {
			fr: "Peut-on payer pour être en tête des réponses de ChatGPT ?",
			en: "Can you pay to be at the top of ChatGPT’s answers?",
		},
		a: {
			fr: "Non. Ni Mentazia ni personne ne peut acheter une place dans les réponses des IA. Méfiez-vous de toute promesse de première place garantie. Ce qui fonctionne : un site lisible, des contenus qui répondent aux questions et une présence dans les sources que les IA consultent. Mentazia vous dit précisément lesquelles.",
			en: "No. Neither Mentazia nor anyone else can buy a place in AI answers. Be wary of any guaranteed first-place promise. What works: a readable site, content that answers the questions, and presence in the sources AI consults. Mentazia tells you exactly which ones.",
		},
	},
	{
		q: { fr: "En combien de temps voit-on des résultats ?", en: "How long until results show?" },
		a: {
			fr: "Les corrections techniques sont prises en compte en quelques jours à quelques semaines par les IA qui cherchent sur le web. Les nouveaux contenus et la présence sur les sources citées agissent en général en 1 à 3 mois. Mentazia mesure chaque étape, pour que vous sachiez ce qui marche.",
			en: "AI that searches the web picks up technical fixes within days to weeks. New content and presence on cited sources usually take effect in 1 to 3 months. Mentazia measures every step, so you know what works.",
		},
	},
	{
		q: { fr: "Faut-il un développeur ?", en: "Do I need a developer?" },
		a: {
			fr: "Non. Sur WordPress, l’extension Mentazia GEO applique les corrections techniques en un clic. Sur un autre site, Mentazia fournit les fichiers prêts à copier, et l’API permet aux agences de les intégrer.",
			en: "No. On WordPress, the Mentazia GEO plugin applies the technical fixes in one click. On other sites, Mentazia provides ready-to-copy files, and the API lets agencies integrate them.",
		},
	},
	{
		q: {
			fr: "Que faire si une IA dit quelque chose de faux sur ma marque ?",
			en: "What if AI says something false about my brand?",
		},
		a: {
			fr: "Mentazia montre l’extrait exact et, souvent, la source d’où vient l’erreur. On la corrige à la source (site, fiche, article), puis on mesure quand les IA cessent de la répéter.",
			en: "Mentazia shows the exact quote and, often, the source of the mistake. You fix it at the source (site, listing, article), then measure when AI stops repeating it.",
		},
	},
	{
		q: {
			fr: "Je n’ai pas le temps de tout faire : que proposez-vous ?",
			en: "I don’t have time to do it all: what do you offer?",
		},
		a: {
			fr: "L’accompagnement GEO : nos experts rédigent vos pages, gèrent les relations presse et créent vos fiches sur les sites que les IA citent. Vous validez chaque livrable avant publication, depuis Mentazia.",
			en: "GEO services: our experts write your pages, run press relations and create your listings on the sites AI cites. You approve every deliverable before it goes live, inside Mentazia.",
		},
	},
];

// ── GEO services ───────────────────────────────────────────────────────────

export const SERVICES_TITLE: Localized = {
	fr: "Accompagnement GEO : nos experts le font pour vous",
	en: "GEO services: our experts do it for you",
};

export const SERVICES_INTRO: Localized = {
	fr: "Mentazia vous dit précisément quoi faire pour être recommandé par les IA. L’accompagnement le fait pour vous : pages rédigées, relations presse, fiches sur les sites que les IA citent, corrections d’informations. Vous validez tout avant publication et vous voyez l’effet de chaque action dans Mentazia.",
	en: "Mentazia tells you exactly what to do to get recommended by AI. Our services do it for you: pages written, press relations, listings on the sites AI cites, fact corrections. You approve everything before it goes live and see the effect of every action in Mentazia.",
};

export const SERVICE_PILLARS: { title: Localized; text: Localized; points: Localized[] }[] = [
	{
		title: { fr: "Rédaction de pages", en: "Page writing" },
		text: {
			fr: "Des pages qui répondent aux questions exactes que vos clients posent aux IA, avec les faits que les IA aiment citer.",
			en: "Pages that answer the exact questions your customers ask AI, with the facts AI likes to cite.",
		},
		points: [
			{ fr: "FAQ, comparatifs, guides, pages d’offre", en: "FAQs, comparisons, guides, offer pages" },
			{ fr: "Réécriture des pages existantes pour être citables", en: "Rewriting existing pages to be citable" },
			{ fr: "Données structurées incluses", en: "Structured data included" },
		],
	},
	{
		title: { fr: "Relations presse", en: "Press relations" },
		text: {
			fr: "Des communiqués et des articles dans les médias que les IA lisent vraiment pour vos questions, repérés par Mentazia.",
			en: "Press releases and articles in the media AI actually reads for your questions, found by Mentazia.",
		},
		points: [
			{ fr: "Ciblage des médias cités dans les réponses", en: "Targeting the media cited in answers" },
			{ fr: "Rédaction et diffusion des communiqués", en: "Writing and distributing releases" },
			{ fr: "Suivi des retombées", en: "Coverage tracking" },
		],
	},
	{
		title: { fr: "Fiches sur les sites cités", en: "Listings on cited sites" },
		text: {
			fr: "Annuaires, comparateurs, sites d’avis, plateformes sectorielles : nous créons ou corrigeons vos fiches là où vos concurrents sont cités et pas vous.",
			en: "Directories, comparison sites, review sites, industry platforms: we create or fix your listings where competitors are cited and you are not.",
		},
		points: [
			{ fr: "Fiches complètes et cohérentes", en: "Complete, consistent listings" },
			{ fr: "Campagnes d’avis clients conformes", en: "Compliant customer review campaigns" },
			{ fr: "Présence sur les forums et réseaux cités", en: "Presence on cited forums and networks" },
		],
	},
	{
		title: { fr: "SEO technique et corrections", en: "Technical SEO and corrections" },
		text: {
			fr: "Pas de GEO sans SEO : vos pages indexées par Google et Bing, rapides et bien balisées, et les informations fausses corrigées à leur source.",
			en: "No GEO without SEO: your pages indexed by Google and Bing, fast and well tagged, and false information fixed at its source.",
		},
		points: [
			{
				fr: "Indexation de chaque page vérifiée dans Google et Bing",
				en: "Indexing of every page checked in Google and Bing",
			},
			{
				fr: "Liens obtenus sur les pages que les IA citent",
				en: "Links earned on the pages AI cites",
			},
			{ fr: "Vitesse, canonical, hreflang, liens cassés", en: "Speed, canonical, hreflang, broken links" },
			{
				fr: "robots.txt, llms.txt, données structurées, IndexNow",
				en: "robots.txt, llms.txt, structured data, IndexNow",
			},
			{ fr: "Correction des erreurs reprises par les IA", en: "Fixing mistakes repeated by AI" },
		],
	},
];

export const SERVICE_PROCESS: { title: Localized; text: Localized }[] = [
	{
		title: { fr: "Diagnostic offert", en: "Free diagnosis" },
		text: {
			fr: "Sous 1 jour ouvré, un expert analyse votre visibilité dans les IA, vos concurrents et les sources citées.",
			en: "Within 1 business day, an expert reviews your AI visibility, your competitors and the cited sources.",
		},
	},
	{
		title: { fr: "Proposition chiffrée", en: "Priced proposal" },
		text: {
			fr: "Un plan d’action concret, livrable par livrable, avec le prix et les délais. Rien n’est facturé avant votre accord.",
			en: "A concrete action plan, deliverable by deliverable, with price and timing. Nothing is billed before you agree.",
		},
	},
	{
		title: { fr: "Production", en: "Production" },
		text: {
			fr: "Nos rédacteurs et chargés de relations presse produisent chaque livrable. Vous suivez l’avancement en direct dans Mentazia.",
			en: "Our writers and press officers produce each deliverable. You follow progress live in Mentazia.",
		},
	},
	{
		title: { fr: "Votre validation", en: "Your approval" },
		text: {
			fr: "Chaque texte vous est soumis. Vous validez ou demandez des modifications en un clic. Rien n’est publié sans votre accord.",
			en: "Every text is submitted to you. You approve or ask for changes in one click. Nothing goes live without your approval.",
		},
	},
	{
		title: { fr: "Publication et mesure", en: "Publishing and measurement" },
		text: {
			fr: "Nous publions, vous recevez le lien, et Mentazia mesure l’effet sur votre visibilité dans les IA, semaine après semaine.",
			en: "We publish, you get the link, and Mentazia measures the effect on your AI visibility, week after week.",
		},
	},
];

export const SERVICE_ENTERPRISE: { title: Localized; text: Localized }[] = [
	{
		title: { fr: "Circuit de validation", en: "Approval process" },
		text: {
			fr: "Aucune publication sans accord écrit dans Mentazia, horodaté et nominatif. Chaque personne que vous invitez peut relire : marketing, juridique, conformité.",
			en: "Nothing published without a written, timestamped, named approval in Mentazia. Everyone you invite can review: marketing, legal, compliance.",
		},
	},
	{
		title: { fr: "Traçabilité complète", en: "Full audit trail" },
		text: {
			fr: "Chaque action, commentaire et changement de statut est conservé dans l’historique de la mission, sans possibilité de modification.",
			en: "Every action, comment and status change is kept in the mission history and cannot be edited.",
		},
	},
	{
		title: { fr: "Engagements de service", en: "Service levels" },
		text: {
			fr: "Réponse sous 1 jour ouvré, livrables à date fixe, chef de projet dédié et comité de pilotage mensuel pour l’offre Entreprise.",
			en: "Answer within 1 business day, deliverables on fixed dates, dedicated project manager and monthly steering committee on the Enterprise offer.",
		},
	},
	{
		title: { fr: "Confidentialité", en: "Confidentiality" },
		text: {
			fr: "Accord de confidentialité, accès limités aux personnes de votre organisation, données hébergées sur nos serveurs et jamais revendues.",
			en: "Non-disclosure agreement, access limited to your organization’s members, data hosted on our servers and never resold.",
		},
	},
];

export const SERVICE_NEVER: Localized[] = [
	{ fr: "Faux avis, faux comptes ou avis achetés", en: "Fake reviews, fake accounts or bought reviews" },
	{ fr: "Contenus générés en masse sans relecture humaine", en: "Mass-generated content without human review" },
	{ fr: "Liens ou articles sponsorisés non signalés comme tels", en: "Undisclosed sponsored links or articles" },
	{ fr: "Promesse de première place garantie", en: "Guaranteed first-place promises" },
];

export const SERVICES_FAQ: Faq[] = [
	{
		q: { fr: "Garantissez-vous la première place dans ChatGPT ?", en: "Do you guarantee first place in ChatGPT?" },
		a: {
			fr: "Non, et personne ne peut le faire honnêtement : les IA ne vendent pas leurs recommandations. Nous nous engageons sur les moyens (livrables, délais, qualité) et Mentazia mesure les résultats chaque semaine, en toute transparence.",
			en: "No, and nobody honestly can: AI does not sell its recommendations. We commit to the means (deliverables, timing, quality), and Mentazia measures results every week, transparently.",
		},
	},
	{
		q: { fr: "Qui rédige les contenus ?", en: "Who writes the content?" },
		a: {
			fr: "Des rédacteurs spécialisés, qui s’appuient sur les données de Mentazia (questions, sources citées, concurrents). Les outils d’IA peuvent aider à préparer un texte, mais chaque livrable est relu par un humain, puis par vous.",
			en: "Specialized writers, working from Mentazia’s data (questions, cited sources, competitors). AI tools may help draft, but every deliverable is reviewed by a person, then by you.",
		},
	},
	{
		q: { fr: "Faut-il un abonnement Mentazia ?", en: "Do I need a Mentazia subscription?" },
		a: {
			fr: "Oui : c’est lui qui mesure l’effet de chaque action et qui vous permet de suivre et valider les livrables. Si vous n’en avez pas encore, la proposition inclut l’abonnement adapté.",
			en: "Yes: it measures the effect of every action and lets you follow and approve deliverables. If you don’t have one yet, the proposal includes the right plan.",
		},
	},
	{
		q: {
			fr: "Dans quels pays et quelles langues intervenez-vous ?",
			en: "Which countries and languages do you cover?",
		},
		a: {
			fr: "En français et en anglais, d’abord pour l’Afrique francophone (Côte d’Ivoire, Sénégal, Cameroun…) et l’Europe. Les prix sont proposés en FCFA, en euros ou en dollars.",
			en: "In French and English, first for French-speaking Africa (Côte d’Ivoire, Senegal, Cameroon…) and Europe. Prices are offered in CFA francs, euros or dollars.",
		},
	},
	{
		q: { fr: "Puis-je arrêter quand je veux ?", en: "Can I stop whenever I want?" },
		a: {
			fr: "Après l’engagement minimum (3 mois pour Essentiel et Croissance, 12 mois pour Entreprise), l’accompagnement se résilie avec un mois de préavis. Tout ce qui a été publié vous appartient.",
			en: "After the minimum commitment (3 months for Essential and Growth, 12 months for Enterprise), services can be cancelled with one month’s notice. Everything published belongs to you.",
		},
	},
];
