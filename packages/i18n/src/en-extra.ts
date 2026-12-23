// Hand-written English for French source text that never went through the translation maps.
// Keys with {0}, {1}… match the same text with numbers in those places.
export const EN_EXTRA: Record<string, string> = {
	// Words with several English sources: the most common reading wins
	"Se connecter": "Sign in",
	"Connexion…": "Signing in…",
	Aucun: "None",
	Enregistrer: "Save",
	Retour: "Back",
	Réessayer: "Try again",
	Utilisateurs: "Users",
	"Tous les modèles": "All Models",
	"Avec la marque": "Branded",
	"Sans la marque": "Unbranded",
	"(aucune marque citée)": "(no brand mentions)",
	"Des contenus nouveaux à publier ou à obtenir (comparatifs, guides, classements) sur les sujets où vous êtes absent.":
		"Net-new content to publish or earn (comparisons, guides, best-of lists) on topics you are absent from.",

	// Brand and page titles
	"Soyez la marque que l’IA recommande.": "Be the brand AI recommends.",
	"Mesurez et améliorez la visibilité de votre marque dans ChatGPT, Gemini, Google AI et les autres IA.":
		"Measure and grow your brand’s visibility in ChatGPT, Gemini, Google AI and other AI assistants.",
	Inscription: "Sign up",
	Connexion: "Sign in",
	"Mot de passe oublié": "Reset password",
	"Nouveau mot de passe": "New password",
	Autorisation: "Authorize",
	"Accepter l’invitation": "Accept invitation",
	"404 · Page introuvable": "404 · Page not found",
	Organisation: "Organization",
	Marque: "Brand",

	// Return from Stripe Checkout
	"Nous attendons la confirmation du paiement par Stripe. Cela prend quelques secondes.":
		"We are waiting for Stripe to confirm the payment. This takes a few seconds.",
	"Paiement pas encore confirmé": "Payment Not Confirmed Yet",
	"Vérifier à nouveau": "Check Again",
	"Le problème persiste ? Contactez-nous en indiquant l’adresse e-mail de votre compte, sans payer une seconde fois.":
		"Still stuck? Contact us with your account’s e-mail address, without paying a second time.",

	// Sign-up and sign-in panel
	"Voyez si ChatGPT, Gemini et Google AI recommandent votre marque":
		"See whether ChatGPT, Gemini and Google AI recommend your brand",
	"Comparez-vous à vos concurrents, prompt par prompt": "Compare yourself with competitors, prompt by prompt",
	"Découvrez les sources que les IA citent, et où vous manquez": "See which sources AI cites, and where you’re missing",
	"Recevez un plan d’action concret pour gagner des citations": "Get a concrete action plan to earn citations",
	"Suivez votre visibilité sur tous les grands moteurs IA": "Track your visibility across every major AI engine",
	"Prompts, marques et utilisateurs illimités": "Unlimited prompts, brands and users",
	"Méthode transparente : chaque réponse brute est consultable": "Transparent method: every raw answer is viewable",
	"Vos données restent sur votre serveur": "Your data stays on your server",
	"Envie de voir avant de vous inscrire ?": "Want to look around before signing up?",
	"Des chiffres que vous pouvez vérifier": "Numbers you can check",
	"Chaque score renvoie aux réponses réelles des IA et aux sources qu’elles citent. Aucune boîte noire : vous voyez exactement ce que vos clients voient.":
		"Every score links back to the real AI answers and the sources they cite. No black box: you see exactly what your customers see.",
	"Voir la démo": "See the demo",
	"Moteurs suivis": "Engines tracked",
	Tarifs: "Pricing",
	Contact: "Contact",
	"Offres à partir de {0} $/mois. Sans engagement.": "Plans start at ${0}/mo. Cancel any time.",
	"continuant avec Google,": "continuing with Google",
	"créant un compte,": "creating an account",
	"vous abonnant,": "subscribing",
	"Nous contacter": "Contact us",

	// Platforms and plans
	"Modèles IA interrogés sans recherche web : les réponses reflètent ce que le modèle a appris.":
		"LLMs called without web-search tools, so answers show what the model was trained on.",
	"Modèles IA interrogés avec leur recherche web native : les réponses s’appuient sur les dernières mises à jour de leur index.":
		"LLMs called with their native web-search tools, so answers are grounded using recent updates to their web index.",
	"Moteurs réels (interface)": "Scraped Engines",
	"API des modèles IA": "LLM APIs",
	"API IA premium (avec recherche web)": "Premium LLM APIs",
	"éléments ajoutés. Retirez-en un pour en ajouter un nouveau.": "items added. Remove an item to add a new one.",
	"éléments saisis.": "items entered.",
	"Ajoutez, modifiez ou supprimez les prompts suivis pour votre marque.":
		"Add, edit, or remove your brand tracking keywords and prompts.",
	Visibilité: "Visibility",
	analyses: "evaluations",
	Aucune: "None",

	// Support chat in the demo
	"👋 Bienvenue dans la démo Mentazia : ce sont des données d’exemple en lecture seule, explorez librement. Posez-moi vos questions au fil de la visite.":
		"👋 You’re in the Mentazia demo: it’s read-only sample data, so click around freely. Ask me anything as you go.",
	"Quand vous êtes prêt :": "Whenever you’re ready:",

	// Applied on your site
	"Appliqué sur votre site": "Applied on Your Site",
	"Ce que Mentazia a mis en place sur votre site, comment le vérifier et l’annuler.":
		"What Mentazia put in place on your site, how to check it and how to undo it.",
	"Les modifications appliquées sur votre site, leur vérification et leur annulation.":
		"The changes applied on your site, their checks and how to undo them.",

	// Edge AI
	"Edge IA": "Edge AI",
	"Vos pages en version IA et le Kit GEO appliqués sur n’importe quel site, depuis votre CDN ou votre serveur.":
		"Your pages in an AI version and the Kit GEO applied on any site, from your CDN or your server.",
	"La version IA de vos pages et le Kit GEO appliqués sur n’importe quel site, depuis votre CDN.":
		"The AI version of your pages and the Kit GEO applied on any site, from your CDN.",

	// Site audit
	"Audit technique": "Site audit",
	"Vérifiez que les IA peuvent lire et citer votre site.": "Check that AI assistants can read and cite your site.",
	"Audit GEO gratuit": "Free GEO audit",
	"Votre site est-il lisible par ChatGPT, Claude, Perplexity et Google AI ? Audit gratuit en 30 secondes.":
		"Can ChatGPT, Claude, Perplexity and Google AI read your site? Free audit in 30 seconds.",
	"Les personnes qui ont lancé l’audit GEO gratuit.": "People who ran the free GEO audit.",

	// Numbers that vary
	"il y a {0} min": "{0}m ago",
	"il y a {0} h": "{0}h ago",
	"il y a {0} j": "{0}d ago",
	"~{0} h": "~{0}h",
	"~{0} j": "~{0}d",
	"~{0} sem.": "~{0}w",
	"{0} sem.": "{0}w",
	"{0} j": "{0}d",
	"{0} h": "{0}h",
	"{0} j {1} h": "{0}d {1}h",
	"{0} sem. {1} j": "{0}w {1}d",
	"Vous avez des modifications non enregistrées ({0}).": "You have unsaved changes ({0}).",
	"Taux de mention de la marque sur {0} analyses": "Brand mention rate across {0} evaluations",
	"{0} citations": "{0} citations",

	// Weekly report, white-label, client report and GEO badge
	Désinscription: "Unsubscribe",
	"Lien invalide": "Invalid link",
	"Ce lien de désinscription est incomplet ou a expiré. Vous pouvez gérer vos e-mails depuis les paramètres de l’application.":
		"This unsubscribe link is incomplete or has expired. You can manage your emails from the app settings.",
	"Ouvrir Mentazia": "Open Mentazia",
	"C’est noté": "Done",
	"Vous ne recevrez plus le bilan hebdomadaire de visibilité IA.":
		"You won’t receive the weekly AI visibility report anymore.",
	"Me réabonner": "Subscribe again",
	"Réabonnement confirmé": "You’re subscribed again",
	"Vous recevrez de nouveau le bilan chaque lundi matin.": "You’ll get the report again every Monday morning.",
	"Se désabonner du bilan hebdomadaire ?": "Unsubscribe from the weekly report?",
	"Vous ne recevrez plus l’e-mail du lundi qui résume votre visibilité dans ChatGPT, Gemini, Perplexity et les autres assistants IA.":
		"You’ll stop getting the Monday email that sums up your visibility in ChatGPT, Gemini, Perplexity and other AI assistants.",
	"Confirmer la désinscription": "Confirm unsubscribe",
	"Score de visibilité dans les réponses des IA (ChatGPT, Gemini, Perplexity…), vérifié par Mentazia.":
		"Visibility score in AI answers (ChatGPT, Gemini, Perplexity…), verified by Mentazia.",
	"Score vérifié par Mentazia": "Score verified by Mentazia",
	"Visibilité dans les réponses IA (30 jours)": "Visibility in AI answers (30 days)",
	"Lisibilité du site par les IA": "Site readability for AI",
	"Le score GEO combine la fréquence à laquelle ChatGPT, Gemini, Perplexity et les autres assistants citent la marque (60 %) et l’accessibilité technique du site pour les robots des IA (40 %).":
		"The GEO score combines how often ChatGPT, Gemini, Perplexity and other assistants mention the brand (60%) with how technically accessible the site is to AI crawlers (40%).",
	"Badge introuvable": "Badge not found",
	"Ce badge n’existe pas ou a été désactivé par la marque.": "This badge doesn’t exist or was turned off by the brand.",
	"Et votre site, les IA le recommandent-elles ?": "And your site: do AI assistants recommend it?",
	"Audit GEO gratuit en 30 secondes, avec les corrections à copier.":
		"Free GEO audit in 30 seconds, with fixes ready to paste.",
	"Tester mon site": "Test my site",
	"Choisissez les e-mails que vous recevez.": "Choose which emails you receive.",
	"Ces réglages s’appliquent à votre compte, dans toutes vos organisations.":
		"These settings apply to your account, across all your organizations.",
	"L’envoi d’e-mails n’est pas encore configuré sur ce serveur. Ajoutez RESEND_API_KEY et RESEND_FROM_EMAIL pour activer le bilan hebdomadaire.":
		"Email isn’t configured on this server yet. Add RESEND_API_KEY and RESEND_FROM_EMAIL to turn on the weekly report.",
	"Bilan hebdomadaire de visibilité IA": "Weekly AI visibility report",
	"Chaque lundi matin : votre visibilité dans ChatGPT, Gemini, Perplexity et les autres assistants, son évolution sur 7 jours, les concurrents qui vous dépassent et vos meilleures opportunités. Une alerte apparaît en tête dès qu’un chiffre bouge de façon significative.":
		"Every Monday morning: your visibility in ChatGPT, Gemini, Perplexity and other assistants, how it moved over 7 days, the competitors overtaking you and your best opportunities. An alert leads the email whenever a number moves significantly.",
	"Recevoir le bilan du lundi": "Get the Monday report",
	"M’envoyer un aperçu maintenant": "Send me a preview now",
	"Marque blanche": "White-label",
	"Votre logo, vos couleurs et vos coordonnées sur les rapports clients.":
		"Your logo, colors and contact details on client reports.",
	"Remettez à vos clients des rapports de visibilité IA à votre nom : votre logo, vos couleurs, vos coordonnées.":
		"Hand your clients AI visibility reports under your own name: your logo, your colors, your contact details.",
	"La marque blanche est incluse dans les offres Pro et Business.":
		"White-label is included in the Pro and Business plans.",
	"Voir les offres": "See plans",
	"Seuls les administrateurs de l’organisation peuvent modifier ces réglages.":
		"Only organization admins can change these settings.",
	"Rapport de visibilité IA": "AI visibility report",
	"Votre client": "Your client",
	"— Propulsé par Mentazia": "— Powered by Mentazia",
	"Identité de l’agence": "Agency identity",
	"Appliquée à tous les rapports PDF téléchargés dans cette organisation.":
		"Applied to every PDF report downloaded in this organization.",
	"Nom de l’agence": "Agency name",
	"Agence Lumière Digitale": "Bright Digital Agency",
	"Logo (PNG ou JPEG, 300 Ko max.)": "Logo (PNG or JPEG, 300 KB max.)",
	"Couleur principale": "Main color",
	"E-mail de contact": "Contact email",
	"Mention en pied de rapport": "Report footer note",
	"Document confidentiel": "Confidential document",
	"Masquer « Propulsé par Mentazia »": "Hide “Powered by Mentazia”",
	"Rapport client": "Client report",
	"Un rapport PDF prêt à envoyer, à vos couleurs.": "A ready-to-send PDF report, in your colors.",
	"Générer le rapport": "Generate the report",
	"Score GEO, visibilité par moteur, concurrents, sources citées, opportunités, audit technique et plan d’action : 4 pages claires que votre client comprend sans explication.":
		"GEO score, visibility per engine, competitors, cited sources, opportunities, technical audit and action plan: 4 clear pages your client understands without explanation.",
	"Langue du rapport": "Report language",
	"Télécharger le PDF": "Download PDF",
	Aperçu: "Preview",
	"La génération prend quelques secondes : l’audit technique du site est relancé s’il date de plus de 10 minutes.":
		"Generation takes a few seconds: the site audit is rerun if it’s more than 10 minutes old.",
	"En un coup d’œil": "At a glance",
	"Score GEO": "GEO score",
	"Réponses analysées": "Answers analyzed",
	"À vos couleurs": "In your colors",
	"Logo, couleur et coordonnées de votre agence sur chaque page.":
		"Your agency’s logo, color and contact details on every page.",
	"Configurer la marque blanche": "Set up white-label",
	"Badge GEO": "GEO badge",
	"Affichez votre score GEO vérifié sur votre site.": "Show your verified GEO score on your site.",
	"Affichez sur votre site un score de visibilité IA vérifié : un signal de confiance pour vos visiteurs, mis à jour chaque jour.":
		"Show a verified AI visibility score on your site: a trust signal for your visitors, updated daily.",
	Publication: "Publishing",
	"Le badge est désactivé par défaut. Une fois activé, toute personne qui a le lien peut voir le score et la page de vérification (nom de la marque, visibilité IA sur 30 jours et score technique).":
		"The badge is off by default. Once on, anyone with the link can see the score and the verification page (brand name, 30-day AI visibility and technical score).",
	"Badge public activé": "Public badge on",
	"Calcul du score en cours…": "Computing the score…",
	"Votre badge": "Your badge",
	Clair: "Light",
	Sombre: "Dark",
	"Recalculer maintenant": "Recompute now",
	"Code HTML (site web, WordPress, Webflow…)": "HTML code (website, WordPress, Webflow…)",
	"Voir la page de vérification": "View the verification page",
	"Générer un nouveau lien (désactive l’ancien code)": "Generate a new link (turns off the old code)",
	// Live AI check
	"Les IA recommandent-elles votre marque ?": "Does AI recommend your brand?",
	"Test gratuit en direct : posez la question de vos clients à ChatGPT, Perplexity et Gemini, et voyez si votre marque est recommandée ou si ce sont vos concurrents.":
		"Free live check: ask ChatGPT, Perplexity and Gemini your customers’ question and see whether they recommend your brand or your competitors.",
	// Badge QR code
	"À imprimer sur une vitrine, un flyer, une carte de visite ou un emballage. Le scan ouvre la page de vérification du score, qui invite chaque visiteur à tester gratuitement son propre site.":
		"Print it on a shop window, a flyer, a business card or packaging. Scanning opens the score’s verification page, which invites every visitor to test their own site for free.",
	"PNG haute définition": "High-resolution PNG",
	"Autocollant SVG": "Sticker SVG",
	"Autocollant PNG": "Sticker PNG",
	"Sécurisé par conception": "Secure by design",
	"Le score affiché est calculé par Mentazia : il ne peut pas être modifié par un tiers.":
		"The score shown is computed by Mentazia: no one else can change it.",
	"Le code ne contient aucune donnée personnelle, seulement un identifiant aléatoire.":
		"The code holds no personal data, only a random identifier.",
	"« Générer un nouveau lien » désactive aussi tous les QR codes déjà imprimés.":
		"“Generate a new link” also turns off every QR code already printed.",
	// AI revenue
	"Revenus IA": "AI Revenue",
	"Ce que les assistants IA vous rapportent : de la visibilité aux commandes, au chiffre d’affaires et au ROI.":
		"What AI assistants bring you: from visibility to orders, revenue and ROI.",
	"Le chiffre d’affaires que les assistants IA vous apportent, de la visibilité à la commande, et le ROI.":
		"The revenue AI assistants bring you, from visibility to orders, and the ROI.",
	// AI traffic
	"Trafic IA": "AI traffic",
	"Les robots IA qui lisent votre site et les visiteurs envoyés par les assistants IA.":
		"The AI crawlers reading your site and the visitors AI assistants send you.",
	"Jour par jour": "Day by day",
	"Robots IA": "AI crawlers",
	"Aucun robot IA dans ces journaux.": "No AI crawler in these logs.",
	"Visiteurs envoyés par les IA": "Visitors sent by AI",
	"Aucune visite venue d’une IA dans ces journaux.": "No visit from an AI in these logs.",
	"Pages d’arrivée": "Landing pages",
	"Pages les plus lues par les IA": "Pages AI reads most",
	"Pages en erreur pour les IA": "Pages failing for AI",
	"Choisir les journaux d’accès de votre site": "Choose your site’s access logs",
	"Analyse dans votre navigateur : vos journaux ne sont jamais envoyés à Mentazia.":
		"Analyzed in your browser: your logs are never sent to Mentazia.",
	"Où trouver ces fichiers ?": "Where do I find these files?",
	"Nginx : /var/log/nginx/access.log (et les fichiers .1, .2.gz pour les jours précédents).":
		"Nginx: /var/log/nginx/access.log (and the .1, .2.gz files for earlier days).",
	"Apache : /var/log/apache2/access.log ou /var/log/httpd/access_log.":
		"Apache: /var/log/apache2/access.log or /var/log/httpd/access_log.",
	"cPanel / o2switch / OVH mutualisé : rubrique « Logs » ou « Raw Access Logs ».":
		"cPanel / shared hosting: the “Logs” or “Raw Access Logs” section.",
	"Cloudflare : Logpush (jeu de données « HTTP requests », format JSON).":
		"Cloudflare: Logpush (“HTTP requests” dataset, JSON format).",
	"Serveur Caddy en Docker : docker compose logs --no-log-prefix caddy > access.log":
		"Caddy in Docker: docker compose logs --no-log-prefix caddy > access.log",
	"Accompagnement GEO": "GEO services",
	Accompagnement: "Services",
	Mission: "Mission",
	"Nos experts rédigent, diffusent et publient pour vous.": "Our experts write, distribute and publish for you.",
	"Nos experts rédigent, diffusent et publient pour vous. Vous validez tout avant publication.":
		"Our experts write, distribute and publish for you. You approve everything before it goes live.",
	"Missions d’accompagnement GEO.": "GEO services missions.",
	"Mission d’accompagnement": "Services mission",
	"Suivi d’une mission d’accompagnement GEO.": "Follow-up of a GEO services mission.",
	"Mettre la plateforme en maintenance avec un message personnalisé.":
		"Put the platform in maintenance mode with a custom message.",
	"Kit GEO": "GEO kit",
	"Votre plan d’action pour être cité par les IA : ce qui compte, dans quel ordre, avec les fichiers prêts.":
		"Your action plan to get cited by AI: what matters, in what order, with the files ready.",
	"Votre plan d’action GEO sur 30, 60 et 90 jours, avec les actifs prêts à appliquer sur votre site.":
		"Your 30, 60 and 90-day GEO action plan, with assets ready to apply to your site.",
	Référencement: "Search engines",
	Laboratoire: "Lab",
	"Testez une page avant de la publier, suivez vos questions par persona, veillez sur les communautés et réglez vos alertes.":
		"Test a page before publishing it, follow your questions by persona, watch communities and set your alerts.",
	"Le socle SEO du GEO : vos pages sont-elles indexées, à quelle position, et qui fait un lien vers vous ?":
		"The SEO foundation of GEO: are your pages indexed, at what position, and who links to you?",
	"Indexation de tout le site, positions sur vos mots-clés, liens entrants, IndexNow, Search Console et Bing.":
		"Indexing of the whole site, positions on your keywords, inbound links, IndexNow, Search Console and Bing.",
	Exactitude: "Accuracy",
	"Repérez les informations fausses que les IA donnent sur votre marque et suivez leur correction.":
		"Spot the false information AI gives about your brand and follow its correction.",
	// AI shopping
	"Achats IA": "AI shopping",
	"Les produits que les IA recommandent : les vôtres, ceux de vos concurrents, les marchands et les prix.":
		"The products AI assistants recommend: yours, your competitors’, the merchants and the prices.",
	// Markdown version check (site audit)
	"Version Markdown pour les IA": "Markdown version for AI",
	Contenus: "Content",
	"Les pages à écrire pour être cité par les IA, rédigées avec vous, et la demande réelle derrière vos prompts.":
		"The pages to write to get cited by AI, drafted with you, and the real demand behind your prompts.",
	"Contenus à créer pour être cité par les IA, brouillons, demande réelle derrière vos prompts.":
		"Content to create to get cited by AI, drafts, and the real demand behind your prompts.",
	"Demande estimée ↓": "Estimated Demand ↓",
	"Demande estimée ↑": "Estimated Demand ↑",
	"Partage et rapports": "Sharing and reports",
	"Tableau de bord partagé, rapport automatique et flux de données pour vos clients.":
		"Shared dashboard, scheduled report and data feed for your clients.",
	Mesurer: "Measure",
	Agir: "Act",
	"Site et trafic": "Site and Traffic",
	Rapports: "Reports",
	// AI demand
	"Demande IA": "AI Demand",
	"Ce que votre marché demande aux IA, en quel volume estimé, et où vos concurrents prennent la place.":
		"What your market asks AI assistants, in what estimated volume, and where your competitors take the spot.",
	"Ce que votre marché demande aux IA : sujets, volumes estimés, part de voix, prompts à suivre et AI Overviews.":
		"What your market asks AI assistants: topics, estimated volumes, share of voice, prompts to track and AI Overviews.",
	Agence: "Agency",
	Portefeuille: "Portfolio",
	"Toutes les marques clientes d’un coup : visibilité, alertes, Kit GEO et connexions.":
		"Every client brand at once: visibility, alerts, GEO Kit and connections.",
	"Audits de prospection : la visibilité IA d’un futur client, en rapport partageable à vos couleurs.":
		"Pitch audits: a future client's AI visibility, as a shareable report in your colors.",
	"Recevez les alertes, rapports et changements de visibilité dans Zapier, Make ou vos outils.":
		"Get alerts, reports and visibility changes in Zapier, Make or your own tools.",
	"Vos chiffres de visibilité IA dans Looker Studio, marque par marque et jour par jour.":
		"Your AI visibility figures in Looker Studio, brand by brand and day by day.",
	Intégrations: "Integrations",
	Paiements: "Payments",
	"Paiements › Configuration": "Payments › Setup",
	"Connexion à Stripe, webhook et synchronisation des prix.": "Stripe connection, webhook and price synchronization.",
	"Mobile money": "Mobile Money",
	"Paiements › Mobile money": "Payments › Mobile Money",
	Paiement: "Payment",
	"Payer par mobile money": "Pay with Mobile Money",
	"Payez votre offre Mentazia d’avance par mobile money, en francs CFA.":
		"Pay for your Mentazia plan in advance with mobile money, in CFA francs.",
	"Paiement mobile money": "Mobile Money Payment",
	"Confirmation de votre paiement mobile money.": "Confirmation of your mobile money payment.",
	"Prestataires mobile money, paiements, rapprochement et remboursements.":
		"Mobile money providers, payments, reconciliation and refunds.",
	"Études de cas": "Case Studies",
	"Étude de cas": "Case Study",
	Baromètre: "Barometer",
	"État des services externes de l’instance : IA, Google, Bing, DataForSEO, Stripe, Resend.":
		"Status of the instance's external services: AI, Google, Bing, DataForSEO, Stripe, Resend.",
	"État du serveur : version, services, disque, sauvegardes, certificats et mise en service.":
		"Server status: version, services, disk, backups, certificates and go-live.",
	"Générer et publier les études de cas des marques qui l’ont accepté.":
		"Generate and publish case studies for brands that agreed.",
	"Autoriser ou refuser la publication d’une étude de cas sur vos résultats.":
		"Allow or refuse publishing a case study of your results.",
	"Panels du baromètre public de la visibilité IA.": "Panels of the public AI visibility barometer.",
	"Paiements › Suivi": "Payments › Follow-Up",
	"Suivi des paiements": "Payment follow-up",
	"Fiche client": "Customer",
	"Revenu récurrent, attrition, relances, remboursements, litiges et journal des événements Stripe.":
		"Recurring revenue, churn, dunning, refunds, disputes and the Stripe event log.",
	"Abonnement, factures et événements Stripe d’une organisation.":
		"An organization's subscription, invoices and Stripe events.",
	"Journal de sécurité": "Security Log",
	"Sécurité du compte": "Account Security",
	Sécurité: "Security",
	"Activez la vérification en deux étapes de votre compte.": "Turn on two-step verification for your account.",
	"Connexions, emprunts d’identité, rôles, clés d’API et seconds facteurs de l’instance.":
		"The instance's sign-ins, impersonations, roles, API keys and second factors.",
};
