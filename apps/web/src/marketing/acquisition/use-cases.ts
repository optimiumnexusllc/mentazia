/**
 * One page per buyer profile. "What Mentazia does" lists only features that
 * exist in the product (see docs/features), described by what they do.
 */

import type { Faq } from "../content";
import type { Localized } from "../paths";

export interface UseCaseStep {
	title: Localized;
	text: Localized;
}

export interface UseCase {
	slug: Localized;
	name: Localized;
	keyword: Localized;
	title: Localized;
	intro: Localized;
	description: Localized;
	problems: Localized[];
	does: UseCaseStep[];
	journey: UseCaseStep[];
	/** Related industry pages, by INDUSTRIES slug. */
	industries: string[];
	faq: Faq[];
}

export const USE_CASES: UseCase[] = [
	{
		slug: { fr: "directeurs-marketing", en: "marketing-directors" },
		name: { fr: "Directeurs marketing", en: "Marketing directors" },
		keyword: { fr: "visibilité ia direction marketing", en: "ai visibility for cmos" },
		title: {
			fr: "Piloter la visibilité de votre marque dans les IA, chiffres à l’appui",
			en: "Steer your brand’s visibility in AI, with numbers to back it",
		},
		intro: {
			fr: "Vos clients demandent conseil à ChatGPT, Gemini ou Google AI avant de vous contacter, et aucun de vos tableaux de bord actuels ne montre ce qu’ils y lisent. Mentazia vous donne une mesure quotidienne, comparée à vos concurrents, et la relie à vos ventes.",
			en: "Your customers ask ChatGPT, Gemini or Google AI for advice before contacting you, and none of your current dashboards shows what they read there. Mentazia gives you a daily measurement, compared with competitors, and ties it to your sales.",
		},
		description: {
			fr: "Mesurez chaque jour si ChatGPT, Gemini et Google AI recommandent votre marque face à vos concurrents, et reliez cette visibilité à vos ventes.",
			en: "Measure daily whether ChatGPT, Gemini and Google AI recommend your brand over competitors, and tie that visibility to your sales.",
		},
		problems: [
			{
				fr: "Le trafic de recherche n’explique plus tout : une partie du choix se fait dans la réponse de l’IA, sans clic.",
				en: "Search traffic no longer tells the whole story: part of the choice happens in the AI answer, without a click.",
			},
			{
				fr: "La direction demande « sommes-nous recommandés par ChatGPT ? » et il n’y a pas de chiffre fiable à donner.",
				en: "Leadership asks “does ChatGPT recommend us?” and there is no reliable number to give.",
			},
			{
				fr: "Il faut arbitrer un budget entre contenus, relations presse et technique sans savoir lequel fait bouger les réponses des IA.",
				en: "You must split budget between content, PR and technical work without knowing which moves AI answers.",
			},
		],
		does: [
			{
				title: { fr: "Une mesure quotidienne face aux concurrents", en: "Daily measurement against competitors" },
				text: {
					fr: "Vos questions clés posées chaque jour aux IA de votre choix, depuis votre pays et dans votre langue : visibilité, part de voix, ton employé et sources citées, avec la marge d’incertitude de chaque taux.",
					en: "Your key questions asked daily to the AIs you choose, from your country and in your language: visibility, share of voice, tone and cited sources, with each rate’s margin of uncertainty.",
				},
			},
			{
				title: { fr: "Ce que l’IA rapporte", en: "What AI brings in" },
				text: {
					fr: "Revenus IA relie les ventes Shopify, WooCommerce ou GA4 aux assistants qui ont amené le client, convertit les devises avec des taux datés et produit chaque mois une page pour la direction.",
					en: "AI Revenue ties Shopify, WooCommerce or GA4 sales to the assistants that brought the customer, converts currencies with dated rates and produces a monthly page for leadership.",
				},
			},
			{
				title: { fr: "La demande réelle derrière les questions", en: "The real demand behind the questions" },
				text: {
					fr: "Demande IA regroupe les questions de votre marché en sujets et estime leur volume mensuel dans votre pays, avec une fourchette et ses sources, pour choisir quoi suivre.",
					en: "AI Demand groups your market’s questions into topics and estimates their monthly volume in your country, with a range and its sources, to decide what to track.",
				},
			},
			{
				title: { fr: "Un plan d’action et des alertes", en: "An action plan and alerts" },
				text: {
					fr: "Le Kit GEO propose un plan sur 30, 60 et 90 jours ; les prévisions à 30 jours, les anomalies expliquées et les alertes arrivent par e-mail, Slack ou Teams.",
					en: "The GEO kit proposes a 30, 60 and 90-day plan; 30-day forecasts, explained anomalies and alerts arrive by email, Slack or Teams.",
				},
			},
		],
		journey: [
			{
				title: { fr: "Semaine 1 : cadrer", en: "Week 1: scope" },
				text: {
					fr: "Choisir le pays, les concurrents et les questions à suivre à partir de Demande IA.",
					en: "Pick the country, competitors and questions to track from AI Demand.",
				},
			},
			{
				title: { fr: "Semaines 2 à 4 : établir la référence", en: "Weeks 2 to 4: set the baseline" },
				text: {
					fr: "Laisser les relevés s’accumuler pour distinguer un vrai écart de la variation naturelle des réponses.",
					en: "Let readings build up to tell a real gap from the natural variation of answers.",
				},
			},
			{
				title: { fr: "Mois 2 et 3 : agir et mesurer", en: "Months 2 and 3: act and measure" },
				text: {
					fr: "Appliquer les recommandations prioritaires du Kit GEO, puis comparer avant et après dans le rapport mensuel.",
					en: "Apply the GEO kit’s priority recommendations, then compare before and after in the monthly report.",
				},
			},
		],
		industries: ["banques", "assurances", "logiciels"],
		faq: [
			{
				q: { fr: "Quels chiffres présenter à la direction ?", en: "Which numbers should I show leadership?" },
				a: {
					fr: "La visibilité (part des réponses qui citent la marque), la part de voix face aux concurrents, leur évolution, et, si votre boutique ou GA4 est connecté, les ventes venues des assistants IA. Mentazia ne parle de progrès que lorsqu’il dépasse la variation naturelle des réponses.",
					en: "Visibility (share of answers naming the brand), share of voice against competitors, their trend, and, if your store or GA4 is connected, sales from AI assistants. Mentazia only reports progress when it exceeds the natural variation of answers.",
				},
			},
			{
				q: { fr: "En combien de temps voit-on un effet ?", en: "How soon do you see an effect?" },
				a: {
					fr: "Cela dépend des moteurs et des actions : une correction technique peut se voir en quelques semaines, une présence dans de nouvelles sources prend plus longtemps. Mentazia ne promet pas de délai ; il mesure.",
					en: "It depends on the engines and the actions: a technical fix can show within weeks, presence in new sources takes longer. Mentazia promises no timeline; it measures.",
				},
			},
		],
	},
	{
		slug: { fr: "agences", en: "agencies" },
		name: { fr: "Agences", en: "Agencies" },
		keyword: { fr: "outil geo pour agence", en: "geo tool for agencies" },
		title: {
			fr: "Vendre et livrer du GEO à vos clients, à vos couleurs",
			en: "Sell and deliver GEO to your clients, under your brand",
		},
		intro: {
			fr: "Vos clients vous demandent ce que les IA disent d’eux. Mentazia vous donne de quoi le leur montrer avant la signature, puis de quoi suivre, améliorer et rendre compte de leur visibilité, sans multiplier les outils.",
			en: "Your clients ask you what AI says about them. Mentazia gives you what you need to show them before they sign, then to track, improve and report on their visibility, without piling up tools.",
		},
		description: {
			fr: "Audits de prospection à vos couleurs, portefeuille par risque, rapports en marque blanche et accès client : le GEO pour les agences, de la vente au suivi.",
			en: "White-label pitch audits, a portfolio ranked by risk, branded reports and client access: GEO for agencies, from the sale to delivery.",
		},
		problems: [
			{
				fr: "Convaincre un prospect sans données sur sa propre marque.",
				en: "Convincing a prospect without data on their own brand.",
			},
			{
				fr: "Produire chaque mois des rapports clients à la main.",
				en: "Building client reports by hand every month.",
			},
			{
				fr: "Suivre des dizaines de marques sans voir lesquelles décrochent.",
				en: "Tracking dozens of brands without seeing which ones are slipping.",
			},
		],
		does: [
			{
				title: { fr: "Audits de prospection", en: "Pitch audits" },
				text: {
					fr: "Quelques questions posées une fois sur une entreprise que vous ne suivez pas encore, présentées à vos couleurs, puis converties en marque suivie sans perdre l’historique.",
					en: "A few questions asked once about a company you don’t track yet, shown under your brand, then converted into a tracked brand without losing history.",
				},
			},
			{
				title: { fr: "Portefeuille par risque", en: "Portfolio by risk" },
				text: {
					fr: "Toutes vos marques sur un écran, classées par visibilité et tendance, part de voix, alertes et avancement du Kit GEO.",
					en: "All your brands on one screen, ranked by visibility and trend, share of voice, alerts and GEO kit progress.",
				},
			},
			{
				title: { fr: "Rapports et accès client", en: "Reports and client access" },
				text: {
					fr: "Marque blanche, tableau de bord partagé en lecture seule, rapport PDF envoyé le 1er du mois ou chaque lundi, et accès client limité à sa seule marque.",
					en: "White label, read-only shared dashboard, PDF report sent on the 1st of the month or every Monday, and client access limited to their own brand.",
				},
			},
			{
				title: { fr: "Vos outils branchés", en: "Your tools connected" },
				text: {
					fr: "Flux CSV/JSON pour Google Sheets et Looker Studio, webhooks pour Zapier ou Make, API REST et serveur MCP ; utilisateurs illimités.",
					en: "CSV/JSON feeds for Google Sheets and Looker Studio, webhooks for Zapier or Make, REST API and MCP server; unlimited users.",
				},
			},
		],
		journey: [
			{
				title: { fr: "Avant la vente", en: "Before the sale" },
				text: {
					fr: "Lancer un audit de prospection et le présenter au client à vos couleurs.",
					en: "Run a pitch audit and present it to the prospect under your brand.",
				},
			},
			{
				title: { fr: "À la signature", en: "At signing" },
				text: {
					fr: "Convertir l’audit en marque suivie, inviter le client avec un accès limité à sa marque.",
					en: "Convert the audit into a tracked brand, invite the client with access limited to their brand.",
				},
			},
			{
				title: { fr: "Chaque mois", en: "Every month" },
				text: {
					fr: "Le rapport part tout seul ; vous consacrez votre temps aux actions du Kit GEO et au portefeuille.",
					en: "The report goes out on its own; you spend your time on GEO kit actions and the portfolio.",
				},
			},
		],
		industries: ["agences"],
		faq: [
			{
				q: {
					fr: "À partir de quelle offre la marque blanche est-elle incluse ?",
					en: "Which plan includes white label?",
				},
				a: {
					fr: "Dès l’offre Pro, avec le tableau de bord partagé, le rapport automatique et les flux de données. L’offre Agency couvre 25 marques.",
					en: "From the Pro plan, with the shared dashboard, automatic report and data feeds. The Agency plan covers 25 brands.",
				},
			},
			{
				q: { fr: "Mes clients voient-ils les autres marques ?", en: "Can my clients see other brands?" },
				a: {
					fr: "Non. Le lien partagé et l’accès client ne montrent que la marque concernée, en lecture seule.",
					en: "No. The shared link and client access show only that brand, read-only.",
				},
			},
		],
	},
	{
		slug: { fr: "e-commerce", en: "ecommerce" },
		name: { fr: "E-commerce", en: "Ecommerce" },
		keyword: { fr: "geo e-commerce chatgpt shopping", en: "ecommerce geo chatgpt shopping" },
		title: {
			fr: "Faire recommander vos produits par ChatGPT, Gemini et Google",
			en: "Get your products recommended by ChatGPT, Gemini and Google",
		},
		intro: {
			fr: "Les assistants IA proposent des produits, des marchands et des prix. Mentazia montre lesquels ils recommandent à vos clients, prépare votre catalogue pour eux et relie leurs visites à vos commandes.",
			en: "AI assistants suggest products, merchants and prices. Mentazia shows which ones they recommend to your customers, prepares your catalog for them and ties their visits to your orders.",
		},
		description: {
			fr: "Voyez quels produits ChatGPT, Gemini et Google recommandent, publiez un flux produits pour les IA et reliez leurs visites à vos commandes.",
			en: "See which products ChatGPT, Gemini and Google recommend, publish a product feed for AI and tie their visits to your orders.",
		},
		problems: [
			{
				fr: "Ne pas savoir si les IA recommandent vos produits ou ceux d’un concurrent, et chez quel marchand.",
				en: "Not knowing whether AI recommends your products or a competitor’s, and at which merchant.",
			},
			{
				fr: "Un catalogue que les agents IA lisent mal : prix, disponibilité ou conditions absents du HTML.",
				en: "A catalog AI agents read poorly: price, availability or terms missing from the HTML.",
			},
			{
				fr: "Des ventes venues des assistants IA mélangées au reste du trafic.",
				en: "Sales from AI assistants mixed in with the rest of the traffic.",
			},
		],
		does: [
			{
				title: { fr: "Achats IA", en: "AI shopping" },
				text: {
					fr: "Les produits que ChatGPT, Gemini et Google recommandent sur vos questions : les vôtres ou ceux de vos concurrents, chez quels marchands et à quel prix.",
					en: "The products ChatGPT, Gemini and Google recommend for your questions: yours or competitors’, at which merchants and at what price.",
				},
			},
			{
				title: { fr: "Flux produits pour les IA", en: "Product feeds for AI" },
				text: {
					fr: "Depuis Shopify, WooCommerce, vos pages ou un CSV, un flux validé au format OpenAI et Google Merchant, hébergé et rafraîchi chaque nuit.",
					en: "From Shopify, WooCommerce, your pages or a CSV, a feed validated to the OpenAI and Google Merchant formats, hosted and refreshed nightly.",
				},
			},
			{
				title: { fr: "Prêt pour les agents IA", en: "Ready for AI agents" },
				text: {
					fr: "Un score sur 100 qui vérifie qu’un agent trouve l’offre, lit le prix et les conditions sans JavaScript et peut aller jusqu’au panier.",
					en: "A score out of 100 checking that an agent finds the offer, reads price and terms without JavaScript and can reach checkout.",
				},
			},
			{
				title: { fr: "Ventes attribuées aux IA", en: "Sales attributed to AI" },
				text: {
					fr: "Les commandes Shopify, WooCommerce ou GA4 venues de ChatGPT, Perplexity, Gemini, Copilot ou Claude, comptées une seule fois, sans donnée personnelle de vos clients.",
					en: "Shopify, WooCommerce or GA4 orders from ChatGPT, Perplexity, Gemini, Copilot or Claude, counted once, without customers’ personal data.",
				},
			},
		],
		journey: [
			{
				title: { fr: "Connecter la boutique", en: "Connect the store" },
				text: {
					fr: "Shopify ou WooCommerce pour le flux, les ventes et l’application des corrections.",
					en: "Shopify or WooCommerce for the feed, sales and applying fixes.",
				},
			},
			{
				title: { fr: "Corriger les fiches", en: "Fix product pages" },
				text: {
					fr: "Données structurées Product, FAQ et descriptions enrichies, en brouillon jusqu’à votre validation.",
					en: "Product structured data, FAQs and richer descriptions, kept as drafts until you approve.",
				},
			},
			{
				title: { fr: "Suivre les recommandations", en: "Track recommendations" },
				text: {
					fr: "Vérifier chaque semaine quels produits les IA citent et ce que ces visites rapportent.",
					en: "Check weekly which products AI names and what those visits bring in.",
				},
			},
		],
		industries: ["e-commerce"],
		faq: [
			{
				q: { fr: "Faut-il Shopify ou WooCommerce ?", en: "Do I need Shopify or WooCommerce?" },
				a: {
					fr: "Non, mais c’est plus simple. Le flux peut aussi être construit à partir des pages produits du site ou d’un fichier CSV.",
					en: "No, but it is simpler. The feed can also be built from the site’s product pages or a CSV file.",
				},
			},
			{
				q: {
					fr: "Mentazia modifie-t-il mes fiches sans mon accord ?",
					en: "Does Mentazia change my product pages without consent?",
				},
				a: {
					fr: "Non. Tout contenu est créé en brouillon ; la publication directe doit être autorisée par un administrateur et confirmée à chaque fois, et chaque modification s’annule.",
					en: "No. Content is created as a draft; direct publishing must be allowed by an admin and confirmed each time, and every change can be undone.",
				},
			},
		],
	},
	{
		slug: { fr: "banques-assurances", en: "banks-insurance" },
		name: { fr: "Banques et assurances", en: "Banks and insurers" },
		keyword: { fr: "réputation ia banque assurance", en: "ai reputation for banks and insurers" },
		title: {
			fr: "Banques et assurances : surveiller ce que les IA disent de vos offres",
			en: "Banks and insurers: monitor what AI says about your products",
		},
		intro: {
			fr: "Un taux erroné, une garantie mal décrite ou une agence fermée citée par une IA peut coûter un client, voire poser un problème de conformité. Mentazia repère ces erreurs, montre leur source et garde une trace de chaque action menée sur votre site.",
			en: "A wrong rate, a misdescribed coverage or a closed branch named by AI can cost a customer, or even raise a compliance issue. Mentazia catches these errors, shows their source and keeps a record of every action taken on your site.",
		},
		description: {
			fr: "Repérez les taux, frais et garanties erronés que les IA donnent sur vos offres, trouvez leur source et gardez une trace de chaque correction.",
			en: "Catch the wrong rates, fees and coverage AI gives about your products, find their source and keep a record of every correction.",
		},
		problems: [
			{
				fr: "Les IA répètent des informations périmées sur vos frais, taux ou garanties.",
				en: "AI repeats outdated information about your fees, rates or coverage.",
			},
			{
				fr: "Chaque contenu publié doit être validé par la conformité.",
				en: "Every published piece of content must be approved by compliance.",
			},
			{
				fr: "Le ton employé sur votre service client pèse sur la confiance.",
				en: "The tone used about your customer service weighs on trust.",
			},
		],
		does: [
			{
				title: { fr: "Exactitude", en: "Accuracy" },
				text: {
					fr: "Chaque réponse qui cite la marque est comparée à votre fiche officielle ; Mentazia signale l’écart, montre d’où il vient et vérifie qu’il disparaît.",
					en: "Every answer naming the brand is compared with your official facts; Mentazia flags the gap, shows where it comes from and checks that it goes away.",
				},
			},
			{
				title: { fr: "Ton et sources", en: "Tone and sources" },
				text: {
					fr: "Le sentiment exprimé sur chaque offre et les sources que les IA citent (comparateurs, presse), produit par produit.",
					en: "The sentiment expressed about each product and the sources AI cites (comparison sites, press), product by product.",
				},
			},
			{
				title: { fr: "Validation et traçabilité", en: "Approval and traceability" },
				text: {
					fr: "Contenus créés en brouillon, publication réservée aux administrateurs avec confirmation, aperçu avant/après, annulation et journal de chaque modification (qui, quand, quoi).",
					en: "Content created as drafts, publishing reserved for admins with confirmation, before/after preview, undo and a log of every change (who, when, what).",
				},
			},
			{
				title: { fr: "Des informations vérifiées pour les agents", en: "Verified information for agents" },
				text: {
					fr: "Un serveur MCP à votre nom, désactivé par défaut, qui ne publie que vos faits de référence et le profil que vous avez rempli, sans texte généré.",
					en: "An MCP server in your name, off by default, that publishes only your reference facts and the profile you filled in, with no generated text.",
				},
			},
		],
		journey: [
			{
				title: { fr: "Écrire la fiche officielle", en: "Write the official facts" },
				text: {
					fr: "Taux, frais, garanties, agences et dirigeants, validés par vos équipes.",
					en: "Rates, fees, coverage, branches and executives, approved by your teams.",
				},
			},
			{
				title: { fr: "Repérer les écarts", en: "Spot the gaps" },
				text: {
					fr: "Les erreurs des IA classées par gravité, avec la source qui les alimente.",
					en: "AI errors ranked by severity, with the source feeding them.",
				},
			},
			{
				title: { fr: "Corriger et prouver", en: "Correct and prove" },
				text: {
					fr: "Corriger la source, puis suivre dans le temps la disparition de l’erreur, journal à l’appui.",
					en: "Fix the source, then track the error’s disappearance over time, with the log as proof.",
				},
			},
		],
		industries: ["banques", "assurances"],
		faq: [
			{
				q: { fr: "Mentazia garantit-il la conformité ?", en: "Does Mentazia guarantee compliance?" },
				a: {
					fr: "Non. Mentazia est un outil de mesure et d’aide à la correction, pas un conseil juridique. Il ne détient pas de certification SOC 2 à ce jour ; vos équipes valident tout contenu avant publication.",
					en: "No. Mentazia is a measurement and correction tool, not legal advice. It holds no SOC 2 certification to date; your teams approve all content before publishing.",
				},
			},
			{
				q: {
					fr: "Peut-on corriger directement une réponse de ChatGPT ?",
					en: "Can you correct a ChatGPT answer directly?",
				},
				a: {
					fr: "Non, aucun outil ne le peut. On corrige les sources que l’IA lit (votre site, les comparateurs, la presse) et on vérifie ensuite que l’erreur disparaît des réponses.",
					en: "No, no tool can. You correct the sources AI reads (your site, comparison sites, press) and then check that the error disappears from answers.",
				},
			},
		],
	},
	{
		slug: { fr: "pme-independants", en: "small-businesses" },
		name: { fr: "PME et indépendants", en: "Small businesses and freelancers" },
		keyword: { fr: "visibilité chatgpt pme", en: "chatgpt visibility for small businesses" },
		title: {
			fr: "PME et indépendants : être cité par ChatGPT sans y passer vos journées",
			en: "Small businesses and freelancers: get named by ChatGPT without spending your days on it",
		},
		intro: {
			fr: "Pas d’équipe marketing, pas de temps à perdre : Mentazia commence gratuitement, vous dit quoi faire en priorité et prépare les fichiers à poser sur votre site.",
			en: "No marketing team, no time to waste: Mentazia starts for free, tells you what to do first and prepares the files to put on your site.",
		},
		description: {
			fr: "Test IA et audit gratuits, offre Free puis Starter à 29 $ ou 15 000 FCFA, fichiers prêts à poser : être cité par ChatGPT sans équipe marketing.",
			en: "Free AI check and audit, Free plan then Starter at $29 or 15,000 CFA francs, ready-made files: get named by ChatGPT without a marketing team.",
		},
		problems: [
			{
				fr: "Ne pas savoir si ChatGPT vous connaît, ni comment le vérifier.",
				en: "Not knowing whether ChatGPT knows you, or how to check.",
			},
			{
				fr: "Des conseils GEO trop techniques ou trop vagues.",
				en: "GEO advice that is too technical or too vague.",
			},
			{
				fr: "Un budget serré, parfois en francs CFA.",
				en: "A tight budget, sometimes in CFA francs.",
			},
		],
		does: [
			{
				title: { fr: "Commencer gratuitement", en: "Start for free" },
				text: {
					fr: "Le test IA pose votre question à plusieurs IA en direct ; l’audit GEO vérifie que les robots des IA peuvent lire votre site. Les deux sans compte.",
					en: "The AI check asks your question to several AIs live; the GEO audit checks that AI crawlers can read your site. Both without an account.",
				},
			},
			{
				title: { fr: "Un suivi à petit prix", en: "Affordable tracking" },
				text: {
					fr: "L’offre Free suit 10 questions chaque semaine sur ChatGPT ; Starter en suit 50 chaque jour.",
					en: "The Free plan tracks 10 questions weekly on ChatGPT; Starter tracks 50 daily.",
				},
			},
			{
				title: { fr: "Des actions prêtes", en: "Ready-made actions" },
				text: {
					fr: "Le Kit GEO donne les fichiers à poser (données structurées, FAQ, llms.txt) et l’extension WordPress les applique en un clic.",
					en: "The GEO kit gives you the files to add (structured data, FAQ, llms.txt) and the WordPress plugin applies them in one click.",
				},
			},
			{
				title: { fr: "De l’aide si besoin", en: "Help when needed" },
				text: {
					fr: "L’Accompagnement GEO rédige vos pages et crée vos fiches sur les sites que les IA citent ; vous validez tout avant publication.",
					en: "GEO services write your pages and create your listings on the sites AI cites; you approve everything before publishing.",
				},
			},
		],
		journey: [
			{
				title: { fr: "Aujourd’hui", en: "Today" },
				text: {
					fr: "Faire le test IA gratuit sur la question que vos clients posent le plus.",
					en: "Run the free AI check on the question your customers ask most.",
				},
			},
			{
				title: { fr: "Cette semaine", en: "This week" },
				text: {
					fr: "Lancer l’audit GEO et poser les corrections proposées.",
					en: "Run the GEO audit and apply the suggested fixes.",
				},
			},
			{
				title: { fr: "Ce mois-ci", en: "This month" },
				text: {
					fr: "Suivre vos questions avec l’offre Free ou Starter et lire le bilan du lundi.",
					en: "Track your questions with the Free or Starter plan and read the Monday report.",
				},
			},
		],
		industries: ["cabinets", "hotellerie", "sante"],
		faq: [
			{
				q: {
					fr: "Combien coûte Mentazia pour une petite entreprise ?",
					en: "How much does Mentazia cost a small business?",
				},
				a: {
					fr: "L’offre Free est gratuite, sans carte. L’offre Starter coûte 29 $ par mois, ou 15 000 FCFA dans la zone franc CFA.",
					en: "The Free plan is free, with no card. The Starter plan costs $29 a month, or 15,000 CFA francs in the CFA franc zone.",
				},
			},
			{
				q: { fr: "Faut-il des compétences techniques ?", en: "Do I need technical skills?" },
				a: {
					fr: "Non pour suivre et lire les résultats. Pour poser les fichiers, l’extension WordPress le fait pour vous ; sur Wix, Shopify, Webflow ou Squarespace, un guide pas à pas est fourni.",
					en: "Not to track and read results. To add the files, the WordPress plugin does it for you; on Wix, Shopify, Webflow or Squarespace, a step-by-step guide is provided.",
				},
			},
		],
	},
];
