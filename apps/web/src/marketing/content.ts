/**
 * The marketing site's copy that comes in sets (industries, cities, glossary,
 * features, FAQ), in both languages. No statistics here: every number on the
 * site comes from the product itself or the plan catalog.
 */

import type { Localized } from "./paths";

export interface Industry {
	slug: Localized;
	name: Localized;
	/** What a customer of this industry asks an AI assistant. */
	questions: Localized[];
	stakes: Localized;
	wins: Localized[];
}

export const INDUSTRIES: Industry[] = [
	{
		slug: { fr: "banques", en: "banks" },
		name: { fr: "Banques et fintechs", en: "Banks and fintechs" },
		questions: [
			{ fr: "Quelle est la meilleure banque en ligne à Abidjan ?", en: "What is the best online bank in Abidjan?" },
			{ fr: "Quelle banque choisir pour une PME ?", en: "Which bank should a small business choose?" },
			{
				fr: "Quel est le transfert d’argent le moins cher vers le Sénégal ?",
				en: "What is the cheapest money transfer to Senegal?",
			},
		],
		stakes: {
			fr: "Le choix d’une banque se fait de plus en plus en demandant conseil à une IA. Si elle cite vos concurrents pour les crédits, les comptes ou les transferts, vous perdez des clients avant même qu’ils visitent votre site.",
			en: "People increasingly choose a bank by asking an AI for advice. If it names your competitors for loans, accounts or transfers, you lose customers before they ever visit your site.",
		},
		wins: [
			{
				fr: "Suivre votre visibilité produit par produit : comptes, crédits, cartes, transferts.",
				en: "Track visibility product by product: accounts, loans, cards, transfers.",
			},
			{
				fr: "Repérer les sources que les IA citent (comparateurs, presse économique) pour y être présent.",
				en: "Find the sources AI cites (comparison sites, business press) and get listed there.",
			},
			{
				fr: "Surveiller le ton employé sur vos frais et votre service client.",
				en: "Watch the tone used about your fees and customer service.",
			},
		],
	},
	{
		slug: { fr: "assurances", en: "insurance" },
		name: { fr: "Assurances", en: "Insurance" },
		questions: [
			{
				fr: "Quelle assurance santé choisir pour ma famille ?",
				en: "Which health insurance should I choose for my family?",
			},
			{ fr: "Quel assureur auto est le plus fiable ?", en: "Which car insurer is the most reliable?" },
		],
		stakes: {
			fr: "Les assurés comparent désormais les offres en posant la question à ChatGPT ou à Google AI. Les assureurs absents de ces réponses disparaissent de la liste courte.",
			en: "Policyholders now compare offers by asking ChatGPT or Google AI. Insurers missing from those answers drop off the shortlist.",
		},
		wins: [
			{
				fr: "Mesurer votre part de voix face aux autres assureurs, ligne par ligne.",
				en: "Measure your share of voice against other insurers, line by line.",
			},
			{
				fr: "Corriger les informations inexactes que les IA répètent sur vos garanties.",
				en: "Correct inaccurate claims AI repeats about your coverage.",
			},
		],
	},
	{
		slug: { fr: "sante", en: "healthcare" },
		name: { fr: "Cliniques et santé", en: "Clinics and healthcare" },
		questions: [
			{
				fr: "Quelle est la meilleure clinique pour un accouchement à Dakar ?",
				en: "What is the best clinic to give birth in Dakar?",
			},
			{ fr: "Où faire un bilan de santé complet ?", en: "Where can I get a full health check-up?" },
		],
		stakes: {
			fr: "En santé, la confiance décide. Être recommandé par l’IA d’un patient, avec un ton positif et des informations exactes, pèse directement sur les prises de rendez-vous.",
			en: "In healthcare, trust decides. Being recommended by a patient’s AI, in a positive tone and with accurate details, directly drives appointments.",
		},
		wins: [
			{
				fr: "Vérifier que vos spécialités, adresses et horaires sont décrits correctement.",
				en: "Check that your specialties, addresses and hours are described correctly.",
			},
			{
				fr: "Suivre le sentiment exprimé sur votre établissement.",
				en: "Track the sentiment expressed about your facility.",
			},
		],
	},
	{
		slug: { fr: "immobilier", en: "real-estate" },
		name: { fr: "Immobilier", en: "Real estate" },
		questions: [
			{
				fr: "Quelle agence immobilière choisir à Casablanca ?",
				en: "Which real-estate agency should I choose in Casablanca?",
			},
			{
				fr: "Quel promoteur est fiable pour acheter sur plan ?",
				en: "Which developer is reliable for buying off-plan?",
			},
		],
		stakes: {
			fr: "Acheteurs et investisseurs, souvent à l’étranger, interrogent les IA pour choisir une agence ou un promoteur. Ces réponses façonnent votre réputation à distance.",
			en: "Buyers and investors, often abroad, ask AI to pick an agency or developer. Those answers shape your reputation from afar.",
		},
		wins: [
			{
				fr: "Être cité sur les questions par quartier et par type de bien.",
				en: "Get named for questions by neighborhood and property type.",
			},
			{
				fr: "Identifier les portails et médias qui alimentent les réponses des IA.",
				en: "Identify the portals and media that feed AI answers.",
			},
		],
	},
	{
		slug: { fr: "hotellerie", en: "hospitality" },
		name: { fr: "Hôtels et tourisme", en: "Hotels and tourism" },
		questions: [
			{
				fr: "Quel hôtel choisir pour un séjour d’affaires à Douala ?",
				en: "Which hotel should I choose for a business trip to Douala?",
			},
			{ fr: "Que faire ce week-end à Marrakech ?", en: "What to do this weekend in Marrakech?" },
		],
		stakes: {
			fr: "Les voyageurs préparent leurs séjours avec des assistants IA. Un hôtel ou une activité absent des recommandations perd des réservations directes au profit des plateformes.",
			en: "Travelers plan trips with AI assistants. A hotel or activity left out of recommendations loses direct bookings to the platforms.",
		},
		wins: [
			{
				fr: "Suivre vos recommandations par type de séjour : affaires, famille, luxe.",
				en: "Track recommendations by trip type: business, family, luxury.",
			},
			{
				fr: "Mettre en avant les avis et guides que les IA reprennent.",
				en: "Highlight the reviews and guides AI picks up.",
			},
		],
	},
	{
		slug: { fr: "e-commerce", en: "ecommerce" },
		name: { fr: "E-commerce et retail", en: "Ecommerce and retail" },
		questions: [
			{
				fr: "Où acheter un smartphone pas cher et fiable en ligne ?",
				en: "Where can I buy a cheap, reliable smartphone online?",
			},
			{
				fr: "Quelle est la meilleure marque de cosmétiques naturels ?",
				en: "What is the best natural cosmetics brand?",
			},
		],
		stakes: {
			fr: "Les assistants IA deviennent des conseillers d’achat. Les marques qu’ils citent captent l’intention d’achat ; les autres doivent payer pour la racheter.",
			en: "AI assistants are becoming shopping advisors. The brands they name capture buying intent; the rest have to pay to buy it back.",
		},
		wins: [
			{
				fr: "Suivre vos produits phares sur les questions d’achat.",
				en: "Track your hero products on buying questions.",
			},
			{
				fr: "Mesurer le trafic que les IA envoient vers vos fiches produits.",
				en: "Measure the traffic AI sends to your product pages.",
			},
		],
	},
	{
		slug: { fr: "education", en: "education" },
		name: { fr: "Écoles et universités", en: "Schools and universities" },
		questions: [
			{
				fr: "Quelle est la meilleure école de commerce en Afrique de l’Ouest ?",
				en: "What is the best business school in West Africa?",
			},
			{
				fr: "Quelle université privée choisir pour l’informatique ?",
				en: "Which private university should I choose for computer science?",
			},
		],
		stakes: {
			fr: "Étudiants et parents comparent les établissements avec l’IA avant de candidater. Votre classement dans ces réponses influence directement les inscriptions.",
			en: "Students and parents compare schools with AI before applying. Where you rank in those answers directly influences enrollment.",
		},
		wins: [
			{ fr: "Suivre votre visibilité par filière et par niveau.", en: "Track visibility by program and degree level." },
			{
				fr: "Corriger les informations dépassées sur vos frais et vos programmes.",
				en: "Fix outdated details about your fees and programs.",
			},
		],
	},
	{
		slug: { fr: "cabinets", en: "professional-services" },
		name: { fr: "Avocats, experts-comptables et conseil", en: "Law, accounting and consulting firms" },
		questions: [
			{
				fr: "Quel cabinet d’avocats d’affaires recommander à Paris ?",
				en: "Which business law firm would you recommend in Paris?",
			},
			{
				fr: "Quel expert-comptable pour créer une entreprise au Cameroun ?",
				en: "Which accountant can help me start a company in Cameroon?",
			},
		],
		stakes: {
			fr: "Les dirigeants demandent aux IA de leur recommander un conseil. Être cité comme expert sur votre spécialité devient un canal de recommandation à part entière.",
			en: "Executives ask AI to recommend an advisor. Being named as an expert in your specialty becomes a referral channel of its own.",
		},
		wins: [
			{
				fr: "Être associé à vos domaines d’expertise précis.",
				en: "Get associated with your exact areas of expertise.",
			},
			{
				fr: "Repérer les annuaires et publications qui comptent pour les IA.",
				en: "Find the directories and publications that count for AI.",
			},
		],
	},
	{
		slug: { fr: "agences", en: "agencies" },
		name: { fr: "Agences marketing et web", en: "Marketing and web agencies" },
		questions: [
			{ fr: "Quelle agence SEO choisir à Abidjan ?", en: "Which SEO agency should I choose in Abidjan?" },
			{ fr: "Comment apparaître dans ChatGPT ?", en: "How do I show up in ChatGPT?" },
		],
		stakes: {
			fr: "Vos clients vous demandent déjà comment apparaître dans ChatGPT. Mentazia vous permet de vendre ce nouveau service à votre nom, avec des rapports en marque blanche.",
			en: "Your clients already ask how to show up in ChatGPT. Mentazia lets you sell that new service under your own name, with white-label reports.",
		},
		wins: [
			{
				fr: "Rapports PDF à votre logo et à vos couleurs, prêts à envoyer.",
				en: "PDF reports with your logo and colors, ready to send.",
			},
			{
				fr: "Un tableau de bord par client, des alertes chaque lundi.",
				en: "A dashboard per client, alerts every Monday.",
			},
		],
	},
	{
		slug: { fr: "logiciels", en: "software" },
		name: { fr: "Éditeurs de logiciels et SaaS", en: "Software and SaaS companies" },
		questions: [
			{ fr: "Quel logiciel de facturation pour une PME ?", en: "Which invoicing software for a small business?" },
			{ fr: "Quelles sont les alternatives à [concurrent] ?", en: "What are the alternatives to [competitor]?" },
		],
		stakes: {
			fr: "Les acheteurs de logiciels demandent aux IA des listes courtes et des alternatives. Être absent de ces listes, c’est disparaître des appels d’offres.",
			en: "Software buyers ask AI for shortlists and alternatives. Missing from those lists means missing from the deal.",
		},
		wins: [
			{
				fr: "Suivre les questions « meilleur outil » et « alternatives à ».",
				en: "Track “best tool” and “alternatives to” questions.",
			},
			{
				fr: "Comparer votre part de voix à celle de vos concurrents directs.",
				en: "Compare your share of voice with direct competitors.",
			},
		],
	},
];

export interface City {
	slug: string;
	name: string;
	country: Localized;
	/** Industries most worth tracking there, by slug of INDUSTRIES. */
	focus: string[];
	example: Localized;
}

export const CITIES: City[] = [
	{
		slug: "abidjan",
		name: "Abidjan",
		country: { fr: "Côte d’Ivoire", en: "Côte d’Ivoire" },
		focus: ["banques", "immobilier", "education"],
		example: { fr: "meilleure banque en ligne à Abidjan", en: "best online bank in Abidjan" },
	},
	{
		slug: "dakar",
		name: "Dakar",
		country: { fr: "Sénégal", en: "Senegal" },
		focus: ["sante", "hotellerie", "banques"],
		example: { fr: "meilleure clinique à Dakar", en: "best clinic in Dakar" },
	},
	{
		slug: "douala",
		name: "Douala",
		country: { fr: "Cameroun", en: "Cameroon" },
		focus: ["hotellerie", "cabinets", "e-commerce"],
		example: { fr: "hôtel d’affaires à Douala", en: "business hotel in Douala" },
	},
	{
		slug: "casablanca",
		name: "Casablanca",
		country: { fr: "Maroc", en: "Morocco" },
		focus: ["immobilier", "e-commerce", "education"],
		example: { fr: "agence immobilière à Casablanca", en: "real-estate agency in Casablanca" },
	},
	{
		slug: "tunis",
		name: "Tunis",
		country: { fr: "Tunisie", en: "Tunisia" },
		focus: ["logiciels", "sante", "education"],
		example: { fr: "entreprise de développement logiciel à Tunis", en: "software development company in Tunis" },
	},
	{
		slug: "paris",
		name: "Paris",
		country: { fr: "France", en: "France" },
		focus: ["cabinets", "logiciels", "e-commerce"],
		example: { fr: "cabinet d’avocats d’affaires à Paris", en: "business law firm in Paris" },
	},
	{
		slug: "bruxelles",
		name: "Bruxelles",
		country: { fr: "Belgique", en: "Belgium" },
		focus: ["cabinets", "agences", "assurances"],
		example: { fr: "agence marketing à Bruxelles", en: "marketing agency in Brussels" },
	},
	{
		slug: "montreal",
		name: "Montréal",
		country: { fr: "Canada (Québec)", en: "Canada (Quebec)" },
		focus: ["logiciels", "agences", "education"],
		example: { fr: "meilleure agence web à Montréal", en: "best web agency in Montreal" },
	},
];

export interface Term {
	slug: Localized;
	term: Localized;
	definition: Localized;
	/** Slugs (French) of related terms. */
	related: string[];
}

export const GLOSSARY: Term[] = [
	{
		slug: { fr: "indexnow", en: "indexnow" },
		term: { fr: "IndexNow", en: "IndexNow" },
		definition: {
			fr: "IndexNow est un protocole ouvert qui permet à un site de prévenir Bing (et Yandex, Seznam, Naver) dès qu’une page est publiée, modifiée ou supprimée, au lieu d’attendre le passage de leur robot. Comme ChatGPT et Copilot s’appuient largement sur l’index de Bing, c’est un moyen simple d’accélérer l’apparition de nouvelles pages dans leurs réponses.",
			en: "IndexNow is an open protocol that lets a site tell Bing (and Yandex, Seznam, Naver) as soon as a page is published, changed or deleted, instead of waiting for their crawler. Since ChatGPT and Copilot rely heavily on Bing’s index, it is a simple way to get new pages into their answers sooner.",
		},
		related: ["geo", "robots-txt"],
	},
	{
		slug: { fr: "geo", en: "geo" },
		term: { fr: "GEO (Generative Engine Optimization)", en: "GEO (Generative Engine Optimization)" },
		definition: {
			fr: "Le GEO regroupe les pratiques qui rendent une marque visible et recommandée dans les réponses des moteurs génératifs : ChatGPT, Gemini, Claude, Perplexity, Google AI Overviews et AI Mode. C’est l’équivalent du SEO pour la recherche par IA : on y travaille l’accessibilité technique du site, le contenu et les sources tierces que les IA consultent.",
			en: "GEO covers the practices that make a brand visible and recommended in the answers of generative engines: ChatGPT, Gemini, Claude, Perplexity, Google AI Overviews and AI Mode. It is the SEO of AI search: it works on the site’s technical accessibility, its content and the third-party sources AI reads.",
		},
		related: ["aeo", "visibilite-ia", "part-de-voix-ia"],
	},
	{
		slug: { fr: "aeo", en: "aeo" },
		term: { fr: "AEO (Answer Engine Optimization)", en: "AEO (Answer Engine Optimization)" },
		definition: {
			fr: "L’AEO désigne l’optimisation pour les moteurs de réponse, qui donnent une réponse directe plutôt qu’une liste de liens. Le terme est souvent employé comme synonyme de GEO.",
			en: "AEO is optimization for answer engines, which give a direct answer instead of a list of links. The term is often used as a synonym for GEO.",
		},
		related: ["geo", "ai-overviews"],
	},
	{
		slug: { fr: "visibilite-ia", en: "ai-visibility" },
		term: { fr: "Visibilité IA", en: "AI visibility" },
		definition: {
			fr: "La part des réponses d’IA qui citent votre marque, sur un ensemble de questions suivies. Mentazia la mesure chaque jour, moteur par moteur, en excluant les questions qui contiennent déjà votre nom.",
			en: "The share of AI answers that mention your brand across a set of tracked questions. Mentazia measures it daily, engine by engine, leaving out questions that already contain your name.",
		},
		related: ["part-de-voix-ia", "prompt-suivi"],
	},
	{
		slug: { fr: "part-de-voix-ia", en: "ai-share-of-voice" },
		term: { fr: "Part de voix IA", en: "AI share of voice" },
		definition: {
			fr: "Parmi les réponses qui citent au moins un acteur de votre marché, la part qui revient à votre marque face à vos concurrents. C’est l’indicateur le plus direct de votre position concurrentielle dans l’IA.",
			en: "Among answers naming at least one player in your market, the share that goes to your brand versus competitors. It is the most direct measure of your competitive position in AI.",
		},
		related: ["visibilite-ia", "sentiment-ia"],
	},
	{
		slug: { fr: "prompt-suivi", en: "tracked-prompt" },
		term: { fr: "Prompt suivi", en: "Tracked prompt" },
		definition: {
			fr: "Une question que vos clients posent aux IA (« meilleure banque en ligne à Abidjan ») et que Mentazia pose à son tour, plusieurs fois par jour, à chaque moteur suivi pour mesurer qui est recommandé.",
			en: "A question your customers ask AI (“best online bank in Abidjan”) that Mentazia asks in turn, several times a day, to each tracked engine to measure who gets recommended.",
		},
		related: ["visibilite-ia", "requetes-generees"],
	},
	{
		slug: { fr: "requetes-generees", en: "query-fan-out" },
		term: { fr: "Requêtes générées (query fan-out)", en: "Query fan-out" },
		definition: {
			fr: "Les recherches web qu’un assistant IA lance lui-même pour répondre à une question. Les connaître indique quels contenus publier pour être trouvé au moment où l’IA cherche.",
			en: "The web searches an AI assistant runs on its own to answer a question. Knowing them tells you what content to publish to be found when the AI searches.",
		},
		related: ["prompt-suivi", "source-citee"],
	},
	{
		slug: { fr: "source-citee", en: "cited-source" },
		term: { fr: "Source citée", en: "Cited source" },
		definition: {
			fr: "Une page web que l’IA cite ou lie dans sa réponse. Les sources les plus citées dans votre marché (médias, comparateurs, annuaires) sont les endroits où votre marque doit être présente.",
			en: "A web page the AI cites or links in its answer. The most-cited sources in your market (media, comparison sites, directories) are where your brand needs to be present.",
		},
		related: ["requetes-generees", "geo"],
	},
	{
		slug: { fr: "sentiment-ia", en: "ai-sentiment" },
		term: { fr: "Sentiment IA", en: "AI sentiment" },
		definition: {
			fr: "Le ton avec lequel une IA parle de votre marque : positif, neutre, négatif ou mitigé. Une marque citée sur un ton négatif peut perdre plus de clients qu’une marque absente.",
			en: "The tone an AI uses about your brand: positive, neutral, negative or mixed. A brand mentioned negatively can lose more customers than one that is not mentioned at all.",
		},
		related: ["part-de-voix-ia", "hallucination"],
	},
	{
		slug: { fr: "hallucination", en: "hallucination" },
		term: { fr: "Hallucination de marque", en: "Brand hallucination" },
		definition: {
			fr: "Une information fausse qu’une IA affirme sur votre marque : prix, adresse, produit, dirigeant. Les détecter tôt permet de corriger les sources qui les alimentent.",
			en: "A false claim an AI makes about your brand: price, address, product, leadership. Catching them early lets you fix the sources that feed them.",
		},
		related: ["sentiment-ia", "source-citee"],
	},
	{
		slug: { fr: "robots-ia", en: "ai-crawlers" },
		term: { fr: "Robots IA", en: "AI crawlers" },
		definition: {
			fr: "Les programmes qui lisent les sites pour les IA. Certains servent à répondre en direct (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot), d’autres à entraîner les modèles (GPTBot, ClaudeBot, Google-Extended). Les bloquer par erreur dans robots.txt rend un site invisible.",
			en: "The programs that read websites for AI. Some answer in real time (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot), others train models (GPTBot, ClaudeBot, Google-Extended). Blocking them by mistake in robots.txt makes a site invisible.",
		},
		related: ["llms-txt", "robots-txt"],
	},
	{
		slug: { fr: "robots-txt", en: "robots-txt" },
		term: { fr: "robots.txt", en: "robots.txt" },
		definition: {
			fr: "Le fichier, à la racine d’un site, qui indique aux robots ce qu’ils peuvent lire. C’est le premier endroit à vérifier quand une IA ne cite jamais un site.",
			en: "The file at a site’s root that tells crawlers what they may read. It is the first place to check when an AI never cites a site.",
		},
		related: ["robots-ia", "llms-txt"],
	},
	{
		slug: { fr: "llms-txt", en: "llms-txt" },
		term: { fr: "llms.txt", en: "llms.txt" },
		definition: {
			fr: "Un fichier texte proposé comme standard, placé à la racine d’un site, qui résume en Markdown ce que fait l’entreprise et liste ses pages essentielles, pour que les modèles de langage la comprennent vite.",
			en: "A proposed standard text file at a site’s root that summarizes in Markdown what the company does and lists its key pages, so language models understand it quickly.",
		},
		related: ["robots-txt", "donnees-structurees"],
	},
	{
		slug: { fr: "donnees-structurees", en: "structured-data" },
		term: { fr: "Données structurées (schema.org)", en: "Structured data (schema.org)" },
		definition: {
			fr: "Des balises JSON-LD qui décrivent de façon univoque une organisation, un produit, une FAQ ou un article. Elles aident moteurs de recherche et IA à comprendre et à citer une page sans ambiguïté.",
			en: "JSON-LD tags that unambiguously describe an organization, product, FAQ or article. They help search engines and AI understand and cite a page without ambiguity.",
		},
		related: ["llms-txt", "geo"],
	},
	{
		slug: { fr: "ai-overviews", en: "ai-overviews" },
		term: { fr: "Google AI Overviews et AI Mode", en: "Google AI Overviews and AI Mode" },
		definition: {
			fr: "Les réponses générées par l’IA de Google au-dessus des résultats de recherche (AI Overviews) ou en mode conversation (AI Mode). Elles citent un petit nombre de sources : y figurer devient un enjeu majeur du référencement.",
			en: "The AI-generated answers Google shows above search results (AI Overviews) or in a conversational mode (AI Mode). They cite a handful of sources: being one of them is now a major search goal.",
		},
		related: ["geo", "aeo"],
	},
];

export interface Faq {
	q: Localized;
	a: Localized;
}

export const HOME_FAQ: Faq[] = [
	{
		q: { fr: "Qu’est-ce que Mentazia ?", en: "What is Mentazia?" },
		a: {
			fr: "Mentazia est une plateforme de GEO : elle mesure chaque jour si ChatGPT, Gemini, Claude, Perplexity, Google AI et Copilot recommandent votre marque, face à vos concurrents, et vous dit quoi faire pour être cité davantage.",
			en: "Mentazia is a GEO platform: it measures every day whether ChatGPT, Gemini, Claude, Perplexity, Google AI and Copilot recommend your brand versus your competitors, and tells you what to do to get cited more.",
		},
	},
	{
		q: { fr: "Quels moteurs d’IA sont suivis ?", en: "Which AI engines are tracked?" },
		a: {
			fr: "ChatGPT, Google AI Mode, Google AI Overviews, Gemini, Microsoft Copilot, Claude, Perplexity, Mistral, DeepSeek, Qwen, Kimi et Grok, selon votre offre.",
			en: "ChatGPT, Google AI Mode, Google AI Overviews, Gemini, Microsoft Copilot, Claude, Perplexity, Mistral, DeepSeek, Qwen, Kimi and Grok, depending on your plan.",
		},
	},
	{
		q: {
			fr: "Pouvez-vous garantir la première place dans ChatGPT ?",
			en: "Can you guarantee the top spot in ChatGPT?",
		},
		a: {
			fr: "Non, et personne ne le peut : les réponses des IA varient et ne s’achètent pas. Mentazia vous donne une mesure fiable, les causes de votre position et un plan d’action priorisé pour progresser.",
			en: "No, and nobody can: AI answers vary and can’t be bought. Mentazia gives you a reliable measure, the reasons behind your position and a prioritized action plan to improve it.",
		},
	},
	{
		q: { fr: "Mentazia fonctionne-t-il en français ?", en: "Does Mentazia work in French?" },
		a: {
			fr: "Oui. L’interface, les rapports et les e-mails existent en français et en anglais, et vos questions sont suivies dans la langue de votre marché.",
			en: "Yes. The interface, reports and emails exist in French and English, and your questions are tracked in your market’s language.",
		},
	},
	{
		q: { fr: "Les agences peuvent-elles revendre Mentazia ?", en: "Can agencies resell Mentazia?" },
		a: {
			fr: "Oui. Les offres Pro et Business incluent la marque blanche : vos rapports PDF sortent à votre nom, avec votre logo et vos couleurs.",
			en: "Yes. The Pro and Business plans include white-label: your PDF reports carry your name, logo and colors.",
		},
	},
	{
		q: { fr: "Comment commencer gratuitement ?", en: "How do I start for free?" },
		a: {
			fr: "Lancez le test IA gratuit pour voir si ChatGPT, Perplexity ou Gemini vous recommandent, ou l’audit technique gratuit pour vérifier que les IA peuvent lire votre site. Aucun compte n’est nécessaire.",
			en: "Run the free AI check to see whether ChatGPT, Perplexity or Gemini recommend you, or the free site audit to check that AI can read your site. No account needed.",
		},
	},
];

export interface Feature {
	id: string;
	title: Localized;
	text: Localized;
}

export const FEATURES: Feature[] = [
	{
		id: "tracking",
		title: { fr: "Suivi quotidien, depuis votre pays", en: "Daily tracking, from your country" },
		text: {
			fr: "Vos questions clés posées chaque jour à ChatGPT, Gemini, Claude, Perplexity, Google AI, Copilot et d’autres, comme un internaute d’Abidjan, de Dakar, de Paris ou de New York, dans sa langue (230 pays), avec la demande réelle estimée derrière chaque question.",
			en: "Your key questions asked every day to ChatGPT, Gemini, Claude, Perplexity, Google AI, Copilot and more, as a user in Abidjan, Dakar, Paris or New York would, in their language (230 countries), with the real demand estimated behind each question.",
		},
	},
	{
		id: "share",
		title: { fr: "Part de voix et concurrents", en: "Share of voice and competitors" },
		text: {
			fr: "Qui est recommandé à votre place, sur quelles questions, et comment l’écart évolue semaine après semaine.",
			en: "Who gets recommended instead of you, on which questions, and how the gap moves week after week.",
		},
	},
	{
		id: "sentiment",
		title: { fr: "Erreurs des IA détectées", en: "AI mistakes caught" },
		text: {
			fr: "Chaque réponse qui vous cite est comparée à votre fiche officielle : mauvais prix, ancienne adresse, dirigeant parti. Mentazia montre d’où vient l’erreur et vérifie qu’elle disparaît. Le ton employé sur votre marque est suivi aussi.",
			en: "Every answer that mentions you is checked against your official fact sheet: wrong price, old address, former CEO. Mentazia shows where the mistake comes from and confirms when it’s gone. The tone used about your brand is tracked too.",
		},
	},
	{
		id: "sources",
		title: { fr: "Sources et requêtes des IA", en: "AI sources and searches" },
		text: {
			fr: "Les pages que les IA citent et les recherches qu’elles lancent : la liste précise des endroits où être présent.",
			en: "The pages AI cites and the searches it runs: the exact list of places to be present.",
		},
	},
	{
		id: "audit",
		title: { fr: "Audit technique avec corrections", en: "Site audit with fixes" },
		text: {
			fr: "14 robots IA, contenu lisible sans JavaScript, sitemap, llms.txt, données structurées, et les fichiers corrigés prêts à copier.",
			en: "14 AI crawlers, content readable without JavaScript, sitemap, llms.txt, structured data, and the fixed files ready to paste.",
		},
	},
	{
		id: "search-engines",
		title: { fr: "Référencement Google et Bing", en: "Google and Bing search" },
		text: {
			fr: "Chaque page de votre site vérifiée dans Google et Bing, vos positions sur les mots-clés de votre choix pays par pays (avec les AI Overviews), vos liens face à vos concurrents, et Bing prévenu de chaque nouvelle page par IndexNow.",
			en: "Every page of your site checked in Google and Bing, your positions on the keywords you choose, country by country (with AI Overviews), your links against your competitors, and Bing told about every new page through IndexNow.",
		},
	},
	{
		id: "wordpress",
		title: { fr: "Extension WordPress", en: "WordPress plugin" },
		text: {
			fr: "Robots.txt ouvert aux IA, llms.txt, données structurées, IndexNow et une version Markdown de chaque page, plus légère pour les assistants IA, appliqués en un clic puis synchronisés avec votre audit.",
			en: "AI-ready robots.txt, llms.txt, structured data, IndexNow and a Markdown version of every page, lighter for AI assistants, applied in one click then synced with your audit.",
		},
	},
	{
		id: "opportunities",
		title: { fr: "Opportunités et plan d’action", en: "Opportunities and action plan" },
		text: {
			fr: "Les questions où vous êtes absent et ce qu’il faut publier pour y apparaître, classées par impact.",
			en: "The questions you’re missing from and what to publish to appear, ranked by impact.",
		},
	},
	{
		id: "traffic",
		title: { fr: "Trafic IA et ventes attribuées", en: "AI traffic and attributed sales" },
		text: {
			fr: "En continu : les robots IA qui lisent votre site (vrais ou imitateurs), les pages en erreur pour eux, et les visiteurs envoyés par les assistants IA reliés à vos commandes Shopify, WooCommerce ou GA4, jusqu’au chiffre d’affaires et au ROI. Extension WordPress, script sans cookie ou GA4.",
			en: "Continuously: the AI crawlers reading your site (real or impostors), the pages that fail for them, and visitors sent by AI assistants tied to your Shopify, WooCommerce or GA4 orders, down to revenue and ROI. WordPress plugin, cookie-free script or GA4.",
		},
	},
	{
		id: "kit",
		title: { fr: "Kit GEO prêt à appliquer", en: "Ready-to-apply GEO kit" },
		text: {
			fr: "Plus de 70 recommandations déclenchées par vos données, chacune avec ses fichiers prêts (données structurées, FAQ, pages, llms.txt, Wikidata, annuaires), un plan 30/60/90 jours, et l’application en un clic sur WordPress, Shopify, Webflow, Ghost, GitHub ou tout site via votre CDN, avec aperçu et annulation.",
			en: "Over 70 recommendations triggered by your data, each with its files ready (structured data, FAQs, pages, llms.txt, Wikidata, directories), a 30/60/90-day plan, and one-click apply on WordPress, Shopify, Webflow, Ghost, GitHub or any site through your CDN, with preview and undo.",
		},
	},
	{
		id: "agents",
		title: { fr: "Prêt pour les agents IA", en: "Ready for AI agents" },
		text: {
			fr: "Score de préparation aux agents qui achètent et réservent pour vos clients, flux produits au format ChatGPT et Google, et un serveur MCP à votre nom qui donne aux IA vos informations vérifiées.",
			en: "A readiness score for the agents that buy and book for your customers, product feeds in ChatGPT and Google formats, and an MCP server in your name that gives AI your verified information.",
		},
	},
	{
		id: "lab",
		title: { fr: "Laboratoire et prévisions", en: "Lab and forecasts" },
		text: {
			fr: "Testez une page avant de la publier face aux sources que les IA citent déjà, suivez vos questions par profil de client et en conversation, anticipez à 30 jours, et recevez les alertes sur Slack, Teams ou e-mail.",
			en: "Test a page before publishing it against the sources AI already cites, follow your questions by customer profile and in conversation, look 30 days ahead, and get alerts on Slack, Teams or email.",
		},
	},
	{
		id: "content",
		title: { fr: "Agent de contenus", en: "Content agent" },
		text: {
			fr: "Les pages, FAQ et comparatifs qui vous manquent pour être cité, rédigés avec vous sans inventer un chiffre, puis envoyés en brouillon sur votre WordPress.",
			en: "The pages, FAQs and comparisons you’re missing to get cited, drafted with you without inventing a figure, then sent as drafts to your WordPress.",
		},
	},
	{
		id: "edge",
		title: { fr: "Version IA de votre site, sur tout site", en: "AI version of your site, on any site" },
		text: {
			fr: "Depuis votre CDN ou votre serveur (Cloudflare, Vercel, Netlify, Fastly, nginx…), les agents IA reçoivent une version claire de chaque page, validée par vous, sans rien changer pour vos visiteurs.",
			en: "From your CDN or server (Cloudflare, Vercel, Netlify, Fastly, nginx…), AI agents get a clean version of each page, approved by you, with nothing changed for your visitors.",
		},
	},
	{
		id: "demand",
		title: { fr: "Demande IA", en: "AI demand" },
		text: {
			fr: "Ce que votre marché demande aux IA, sujet par sujet, avec un volume estimé et sa marge d’erreur, les questions à suivre en priorité et les sources des AI Overviews.",
			en: "What your market asks AI, topic by topic, with an estimated volume and its margin of error, the questions to track first and the sources of AI Overviews.",
		},
	},
	{
		id: "shopping",
		title: { fr: "Achats IA", en: "AI shopping" },
		text: {
			fr: "Les produits que ChatGPT, Gemini et Google recommandent à vos clients : les vôtres ou ceux de vos concurrents, chez quels marchands et à quel prix.",
			en: "The products ChatGPT, Gemini and Google recommend to your customers: yours or your competitors’, at which merchants and at what price.",
		},
	},
	{
		id: "digest",
		title: { fr: "Alertes du lundi", en: "Monday alerts" },
		text: {
			fr: "Un bilan e-mail chaque semaine, avec une alerte dès qu’un concurrent passe devant ou que votre visibilité chute.",
			en: "A weekly email report, with an alert as soon as a competitor overtakes you or your visibility drops.",
		},
	},
	{
		id: "reports",
		title: { fr: "Outils pour les agences", en: "Agency tools" },
		text: {
			fr: "Toutes vos marques clientes sur un portefeuille, audits de prospection à vos couleurs, rapport PDF à votre nom chaque mois, accès client limité à sa marque, vos chiffres dans Google Sheets ou Looker Studio et vos alertes dans Zapier ou Make.",
			en: "All your client brands in one portfolio, pitch audits in your colors, a monthly PDF report under your name, client access limited to their brand, your figures in Google Sheets or Looker Studio and your alerts in Zapier or Make.",
		},
	},
	{
		id: "badge",
		title: { fr: "Badge GEO et QR code", en: "GEO badge and QR code" },
		text: {
			fr: "Un score vérifié à afficher sur votre site ou en vitrine, avec un QR code sécurisé.",
			en: "A verified score to show on your site or in your shop window, with a secure QR code.",
		},
	},
	{
		id: "api",
		title: { fr: "API et MCP", en: "API and MCP" },
		text: {
			fr: "Vos données dans vos outils et vos agents IA, par API REST ou serveur MCP.",
			en: "Your data in your tools and AI agents, through a REST API or an MCP server.",
		},
	},
	{
		id: "bilingual",
		title: { fr: "Français et anglais", en: "French and English" },
		text: {
			fr: "Interface, rapports et e-mails dans les deux langues, pour les marchés francophones et internationaux.",
			en: "Interface, reports and emails in both languages, for French-speaking and international markets.",
		},
	},
];
