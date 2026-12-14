# Lancement SEO et GEO de Mentazia

Rédigé le 14 décembre 2026. **J** = jour de l’ouverture publique de mentazia.com (à reporter dans `MENTAZIA_LAUNCH_DATE`). Les dates sont données en « J + n jours » : remplacez-les par le calendrier réel le jour où J est fixé.

Objectif : que Google, Bing et les assistants (ChatGPT, Gemini, Claude, Perplexity, Copilot, AI Overviews) **trouvent, comprennent et citent correctement** Mentazia, en appliquant à Mentazia ce que Mentazia vend.

## 0. À lire avant tout : les délais réels

- Un domaine neuf ne se classe pas en quelques jours. Google indique que l’exploration d’une page demandée peut prendre de quelques jours à quelques semaines, et qu’insister ne l’accélère pas ([Google Search Central](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl)). Comptez **2 à 6 semaines** pour voir la plupart des pages indexées, et **3 à 6 mois** pour des positions stables sur des requêtes concurrentielles (« outil GEO », « visibilité IA »).
- Les assistants s’appuient sur les moteurs (Bing pour Copilot et en partie ChatGPT, Google pour Gemini et AI Overviews) et sur ce que **d’autres sites** disent de la marque. Tant que personne ne parle de Mentazia, les IA en parleront peu, ou mal. Le travail des semaines 1 à 12 vise surtout ces mentions extérieures.
- Les modèles sans recherche web (réponses « de mémoire ») ne connaîtront Mentazia qu’après leur prochain entraînement : des mois. Ne vous fiez pas à eux pour juger le lancement ; regardez les réponses **avec recherche web** (GPT Search, Perplexity Sonar, AI Overviews, Bing AI Mode ; Mentazia ne suit plus l’application Copilot, qui demande une connexion).
- **llms.txt et versions Markdown** : leur utilité est débattue. Google dit que sa recherche n’en a pas besoin et ne les utilise pas ([Google Search Central, AI features](https://developers.google.com/search/docs/appearance/ai-features)). Mentazia les publie pour les autres assistants, parce qu’ils sont générés depuis le site et ne coûtent rien à tenir à jour. Ne les présentez jamais comme un levier de classement.

## 1. Ce qui est déjà en place dans le code

| Élément | Adresse | Remarque |
|---|---|---|
| Version Markdown de chaque page publique | `/<page>.md`, `/index.md` (accueil), `/en.md` ; ou l’adresse de la page avec `Accept: text/markdown` | Écrite depuis le `<main>` rendu par le serveur : même contenu que la page. `<link rel="alternate" type="text/markdown">` dans chaque page + en-tête `Link`, `Vary: Accept`, `Link: rel="canonical"` vers la page HTML. |
| llms.txt | `/llms.txt` | Format llmstxt.org : titre, résumé, faits clés FR/EN, avertissement honnête, listes de liens vers les `.md`. |
| llms-full.txt | `/llms-full.txt` | Faits + texte complet du site (mêmes contenus que les pages). |
| Page presse « Mentazia en bref » | `/presse`, `/en/press` | Faits officiels (prix lus dans le catalogue de facturation), logos, ressources, contact presse. |
| Faits officiels en JSON-LD | `/brand-facts.json` | schema.org `Organization` + `additionalProperty`, `sameAs` dès que les profils existent. |
| Sitemap, robots.txt, IndexNow | `/sitemap.xml`, `/robots.txt`, `/{INDEXNOW_KEY}.txt` | Clé IndexNow créée par `mentazia.sh` ; `sudo ./deploy/mentazia.sh indexnow` renvoie les pages. |

Variables à remplir dans `.env` (puis `sudo ./deploy/mentazia.sh update`) :

| Variable | Exemple | Effet |
|---|---|---|
| `MENTAZIA_LAUNCH_DATE` | `2027-01-12` | Date affichée sur la page presse, dans llms.txt et `/brand-facts.json` (rien n’est affiché tant qu’elle est vide ou mal écrite). |
| `PRESS_CONTACT_EMAIL` | `presse@mentazia.com` | Contact presse ; à défaut `contact@mentazia.com`. Créez la boîte avant de la renseigner. |
| `BRAND_SAME_AS` | `https://www.linkedin.com/company/…, https://x.com/…` | Profils officiels (https seulement, séparés par des virgules) : `sameAs` du JSON-LD et llms.txt. |

## 2. Avant J (J − 7 à J − 1)

1. **Nom légal exact** : « Optimium Nexus, LLC », confirmé par le propriétaire le 14 décembre 2026 et utilisé partout dans le code (`packages/config/src/brand.ts`). Gardez exactement cette orthographe dans Wikidata, Crunchbase et la presse.
2. Créez les boîtes `presse@mentazia.com` (ou gardez `contact@`) et vérifiez qu’elles reçoivent.
3. Créez les **profils officiels** (section 6), même vides, avec le même nom, le même logo (`/icons/mentazia-icon-512.png`) et la même phrase de présentation (le paragraphe de `/presse`).
4. Relisez `/presse` et `/en/press` en production : chaque fait doit être juste au jour J.
5. Préparez le communiqué (section 5) et la liste de 20 journalistes ou médias.
6. **Revérifiez les comparatifs** selon la procédure de la section 9 : la date affichée sur les pages `/comparatifs` doit être celle de votre propre relecture.

## 3. Jour J

| # | Action | Où | Fait |
|---|---|---|---|
| 1 | Ajouter la **propriété de domaine** `mentazia.com` (enregistrement DNS TXT) | [Google Search Console](https://search.google.com/search-console) | ☐ |
| 2 | Envoyer `https://www.mentazia.com/sitemap.xml` | Search Console → Sitemaps | ☐ |
| 3 | Importer le site depuis Search Console (ou vérifier par DNS), envoyer le même sitemap | [Bing Webmaster Tools](https://www.bing.com/webmasters) | ☐ |
| 4 | `sudo ./deploy/mentazia.sh indexnow` (Bing, Yandex, Seznam, Naver) | serveur | ☐ |
| 5 | **Inspecter et demander l’indexation** de 10 pages clés : `/`, `/en`, `/tarifs`, `/en/pricing`, `/geo`, `/en/geo`, `/presse`, `/en/press`, `/test-ia`, `/audit` (quota quotidien limité : pas plus) | Search Console → Inspection de l’URL | ☐ |
| 6 | Vérifier `https://www.mentazia.com/llms.txt`, `/presse.md`, `/brand-facts.json` et le test des résultats enrichis sur `/` | navigateur, [Rich Results Test](https://search.google.com/test/rich-results) | ☐ |
| 7 | Lancer l’**audit GEO gratuit de Mentazia sur mentazia.com** (`/audit`) et corriger tout point rouge | site | ☐ |
| 8 | Renseigner `MENTAZIA_LAUNCH_DATE`, `PRESS_CONTACT_EMAIL`, `BRAND_SAME_AS`, puis `update` | `.env` | ☐ |
| 9 | Créer les marques de suivi dans Mentazia (section 7) pour avoir un **point zéro daté** | app.mentazia.com | ☐ |
| 10 | Publier l’annonce sur la page LinkedIn et le profil du fondateur | LinkedIn | ☐ |

**Google Business Profile** : non pertinent. Il est réservé aux entreprises qui reçoivent des clients sur place ou se déplacent chez eux ; une adresse de domiciliation n’y donne pas droit ([aide Google Business Profile](https://support.google.com/business/answer/3038177)). N’en créez pas.

## 4. Semaines 1 à 12

| Semaine | Priorité | Actions concrètes | Indicateur |
|---|---|---|---|
| S1 (J+1 à J+7) | Index et entité | Search Console : pages découvertes/indexées ; corriger les erreurs. Profils G2, Capterra, SaaSHub, AlternativeTo (section 5.1). Envoyer le communiqué aux médias africains francophones. | Pages indexées ; profils publiés |
| S2 | Lancement communautaire | Product Hunt (préparer la page avec le guide officiel, mobiliser son réseau sans acheter de votes). Article LinkedIn du fondateur : « Ce que les IA répondent quand on leur demande la meilleure banque d’Abidjan ». | Visites, inscriptions au test IA |
| S3 | Annuaires IA | There’s An AI For That, Futurepedia (payants : décider), Startup List Africa, StartupMap Africa, Condia. | Liens obtenus |
| S4 | Contenu de référence | Publier 2 articles du guide (ex. « GEO en Afrique francophone : ce que les IA citent », « llms.txt : utile ou pas ? Ce qu’on sait vraiment »). Premier relevé du baromètre si assez de réponses. | Impressions Search Console |
| S5 | Presse France | Relances aux médias français (section 5.2) avec un angle chiffré du baromètre. | Articles obtenus |
| S6 | Agences | 10 rendez-vous agences (section 5.4), démo de l’audit de prospection en marque blanche. | Agences en essai |
| S7 | Preuves | Si un client accepte : première étude de cas (avec son consentement écrit, via le parcours existant). Sinon, rien : pas de faux témoignage. | — |
| S8 | Mesure | Bilan à mi-parcours : visibilité de Mentazia dans Mentazia (section 7), requêtes Search Console, mentions obtenues. Ajuster les angles presse. | Rapport interne |
| S9 | Entité | Si au moins 2 articles indépendants existent : soumettre l’élément Wikidata (section 6.2). Compléter Crunchbase. | Élément créé |
| S10 | Contenu | 2 pages utiles de plus, sur les questions où Mentazia n’est pas cité (lues dans le suivi). Mettre à jour les pages existantes plutôt que d’en multiplier de quasi identiques. | Position moyenne |
| S11 | Baromètre | Deuxième baromètre mensuel ; envoi aux médias qui ont couvert le premier. | Reprises |
| S12 | Bilan | Rapport complet : indexation, trafic organique, part de voix IA de Mentazia vs concurrents, exactitude des réponses, liens obtenus. Plan du trimestre suivant. | Rapport |

## 5. Mentions extérieures

Les IA citent ce que d’autres sites disent. Ces quatre chantiers fournissent ces mentions.

### 5.1 Annuaires SaaS et IA (vérifiés le 14 décembre 2026)

| Annuaire | Lien | Coût constaté | Note |
|---|---|---|---|
| G2 | [sell.g2.com/create-free-profile](https://sell.g2.com/create-free-profile) | profil gratuit | Avis vérifiés : ne jamais en écrire ou en acheter. |
| Capterra (Gartner Digital Markets) | [capterra.com/vendors](https://www.capterra.com/vendors/) | inscription gratuite, visibilité payante | Une fiche alimente aussi GetApp et Software Advice. |
| Product Hunt | [guide de lancement](https://www.producthunt.com/launch) | gratuit | Lire le guide (« what to avoid ») avant de lancer. |
| AlternativeTo | [alternativeto.net](https://alternativeto.net/) | gratuit (compte) | Ajouter Mentazia comme alternative aux outils de suivi IA. |
| SaaSHub | [saashub.com/submit](https://www.saashub.com/submit) | soumission gratuite | Options payantes de mise en avant. |
| There’s An AI For That | [theresanaiforthat.com/submit](https://theresanaiforthat.com/submit/) | payant (49 $ ou 437 $ constatés) | Décider selon budget. |
| Futurepedia | [futurepedia.io/submit-tool](https://futurepedia.io/submit-tool) | voir la page | — |
| Startup List Africa | [startuplist.africa](https://startuplist.africa/startups) | gratuit | Annuaire des startups africaines. |
| StartupMap Africa | [startupmapafrica.com/submit](https://startupmapafrica.com/submit) | voir la page | — |
| Condia | [thecondia.com/get-startup-listed](https://thecondia.com/get-startup-listed/) | voir la page | Média et base de startups africaines. |

Règle : même nom, même description, même logo, même lien partout ; c’est ce qui permet aux IA de relier ces fiches à une seule entité.

### 5.2 Relations presse

**Angles** (chacun s’appuie sur des données que Mentazia produit réellement ; jamais de chiffre inventé) :

1. **Le baromètre** (`/barometre`) : « Quelles banques, assurances, écoles… les IA recommandent-elles à Abidjan, Dakar, Douala ? » Un tableau par pays, la méthode publique (`/methodologie`). C’est le meilleur sujet presse : il parle des marques locales, pas de Mentazia.
2. **Afrique francophone et IA** : les réponses des IA changent d’un pays à l’autre (Mentazia relève dans 230 pays et 93 langues) ; les marques locales y sont souvent absentes ou décrites avec des erreurs (module Exactitude).
3. **Le SEO ne suffit plus** : du lien à la réponse ; ce que les PME peuvent faire sans budget (test IA et audit gratuits).
4. **Honnêteté** : « Personne ne peut garantir une place dans ChatGPT » ; les pratiques à éviter (faux avis, contenus en masse).

**Médias** (contacts à trouver sur leurs pages « contact » ; ne pas acheter de fichiers) :

| Zone | Média | Lien |
|---|---|---|
| Afrique francophone | We Are Tech Africa (Agence Ecofin) | [wearetech.africa](https://www.wearetech.africa/) |
| Afrique francophone | Agence Ecofin | [ecofinagency.com/english/contacts](https://www.ecofinagency.com/english/contacts) |
| Afrique francophone | CIO Mag | [cio-mag.com](https://cio-mag.com/tag/afrique-francophone/) |
| Afrique francophone | Digital Business Africa | [digitalbusiness.africa](https://www.digitalbusiness.africa/) |
| Sénégal | Socialnetlink | [socialnetlink.org](https://www.socialnetlink.org/) |
| Afrique (FR) | TechCabal en français (guide de pitch) | [techcabal.com/fr](https://techcabal.com/fr/?p=151100) |
| Afrique (EN) | Techpoint Africa | [techpoint.africa/submit-a-tip](https://techpoint.africa/submit-a-tip/) |
| Afrique (EN) | Disrupt Africa | [disrupt-africa.com/about](https://disrupt-africa.com/about/) |
| France | Maddyness | [maddyness.com/contactez-nous](https://www.maddyness.com/contactez-nous/) |
| France | Siècle Digital | [siecledigital.fr/a-propos](https://siecledigital.fr/a-propos/) |
| France | Journal du Net (rubrique SEO) | [journaldunet.com/seo](https://www.journaldunet.com/seo/actualites/) |
| France | Blog du Modérateur | [blogdumoderateur.com](https://www.blogdumoderateur.com/) |
| France | Abondance (SEO) | [abondance.com](https://www.abondance.com/) |
| France | LEPTIDIGITAL | [leptidigital.fr](https://www.leptidigital.fr/) |

**Communiqué** (une page, FR puis EN) : titre factuel ; le paragraphe de `/presse` ; un fait du baromètre ; prix et outils gratuits ; lien vers `/presse` et contact. Envoi individuel, personnalisé, mardi ou mercredi matin ; une relance à J+5, pas plus.

### 5.3 LinkedIn et communautés

- **Page entreprise LinkedIn** + profil du fondateur à jour (poste chez Mentazia, lien vers le site). Rythme : 2 publications par semaine, une donnée concrète par publication (capture d’une réponse d’IA, avec la question et la date).
- **Communautés** : Indie Hackers (récit du lancement), Product Hunt (S2), groupes LinkedIn SEO et marketing francophones, communautés tech locales (Abidjan, Dakar, Douala) via les incubateurs et hubs. Apporter une réponse utile avant de citer Mentazia ; jamais de messages en masse.
- **Événements** à viser en 2027 (dates à vérifier sur leurs sites) : GITEX Africa, VivaTech, salons et meetups SEO francophones.

### 5.4 Partenariats agences

- Cible : agences web, SEO et communication à Abidjan, Dakar, Douala, Casablanca, Tunis, Paris, Bruxelles, Montréal.
- Offre : offre Agency (25 marques), rapports en marque blanche, audits de prospection (`/pitch/…`), portefeuille multi-marques. Démo en 20 minutes sur un prospect réel de l’agence.
- Contrepartie demandée : une mention « outil utilisé » sur leur site ou une étude de cas signée, seulement si elle est vraie.

## 6. Entité de marque

### 6.1 Profils à créer pour `sameAs`

Même nom « Mentazia », même logo, même phrase, lien vers `https://www.mentazia.com`. Une fois créés, collez leurs adresses dans `BRAND_SAME_AS`.

| Profil | Où créer | Priorité |
|---|---|---|
| LinkedIn (page entreprise) | [linkedin.com/company/setup/new](https://www.linkedin.com/company/setup/new/) | J − 7 |
| X | [x.com](https://x.com/) | J − 7 |
| Crunchbase | [crunchbase.com](https://www.crunchbase.com/) | S1 |
| GitHub (organisation) | [github.com/organizations/plan](https://github.com/organizations/plan) | S1 (utile pour l’extension WordPress et le connecteur Looker Studio) |
| Product Hunt | [producthunt.com](https://www.producthunt.com/) | S2 |
| YouTube (démos) | [youtube.com](https://www.youtube.com/) | S4, facultatif |
| G2, Capterra | section 5.1 | S1 |

### 6.2 Brouillon d’élément Wikidata (à soumettre par le propriétaire)

**Quand** : après au moins **deux articles de presse indépendants** sur Mentazia. Wikidata n’accepte que des éléments décrits par des références sérieuses et publiques ([Wikidata:Notability](https://www.wikidata.org/wiki/Wikidata:Notability)) ; un élément sans référence extérieure risque la suppression. **Qui** : le propriétaire, avec son propre compte, en déclarant son lien avec Mentazia sur sa page utilisateur (les conditions d’utilisation de Wikimedia demandent de déclarer les contributions rémunérées).

Les identifiants Q ci-dessous sont à **confirmer dans la recherche de Wikidata au moment de la saisie** (non vérifiables depuis cet environnement) ; les numéros de propriété P sont les propriétés courantes.

| Propriété | Valeur | Référence à joindre |
|---|---|---|
| Libellé (fr, en) | Mentazia | — |
| Description (fr) | plateforme logicielle de visibilité des marques dans les réponses des intelligences artificielles (GEO) | — |
| Description (en) | software platform tracking brand visibility in AI assistant answers (generative engine optimization) | — |
| P31 nature de l’élément | logiciel en tant que service (SaaS) ; application web | article de presse |
| P856 site officiel | https://www.mentazia.com | — |
| P123 éditeur / P178 développeur | Optimium Nexus, LLC (nom exact à vérifier ; créer un élément société seulement s’il a ses propres sources) | page `/presse` |
| P571 date de création, ou P577 date de publication | valeur de `MENTAZIA_LAUNCH_DATE` | communiqué + article |
| P407 langue de l’œuvre | français ; anglais | site |
| P17 pays | États-Unis (pays de la société) — à ne mettre que si une source le dit | page `/a-propos` |
| P2002 nom d’utilisateur X | identifiant sans @ | — |
| P4264 identifiant LinkedIn d’entreprise | partie de l’adresse après `/company/` | — |
| P2088 identifiant Crunchbase d’organisation | partie de l’adresse après `/organization/` | — |
| P2037 nom d’utilisateur GitHub | nom de l’organisation | — |
| P154 logo | uniquement après dépôt du logo sur Wikimedia Commons sous licence libre (décision du propriétaire) | — |

Ne pas saisir : chiffre d’affaires, nombre de clients, fondateurs ou adresses tant qu’aucune source publique ne les donne. Ne jamais saisir d’EIN ni d’adresse personnelle.

## 7. Suivre la visibilité de Mentazia dans Mentazia

### 7.1 Mise en place (J)

- Créer **trois marques** sur le compte opérateur : « Mentazia » marché Côte d’Ivoire / français ; « Mentazia FR » marché France / français ; « Mentazia EN » marché États-Unis / anglais (une marque = un pays et une langue de relevé).
- Site : `https://www.mentazia.com`. Plateformes (4 au choix par marque) : ChatGPT, Google AI Overviews, Google AI Mode et Bing AI Mode ; en premium (recherche web, offre Pro ou plus) : GPT Search, Perplexity Sonar, Claude (web). Perplexity, Grok et Meta ne se suivent qu’en premium.
- **Concurrents** : Profound, Peec AI, AthenaHQ, Scrunch, Otterly.AI, Ahrefs Brand Radar, Semrush (AI Toolkit). Ajouter tout acteur local que les réponses citent.
- **Exactitude** : saisir comme faits de référence le nom légal, le site, les prix des offres, les langues, les marchés et « ne garantit aucune position » (tous lisibles sur `/presse`). Toute réponse d’IA qui les contredit remontera comme erreur, avec ses sources probables.
- **Référencement** : brancher la Search Console et Bing Webmaster de mentazia.com sur la marque.
- **Audit technique** et **Kit GEO** sur mentazia.com : le site doit obtenir ce qu’il recommande aux clients.

### 7.2 Les 30 questions à suivre

Catégorie et achat (FR, marché Côte d’Ivoire et France) :

1. Quel est le meilleur outil pour savoir si ChatGPT recommande ma marque ?
2. Quels outils de GEO recommandes-tu pour une PME ?
3. Comment mesurer la visibilité de mon entreprise dans les réponses de ChatGPT et Gemini ?
4. Quel logiciel suit les mentions d’une marque dans Google AI Overviews ?
5. Outil de suivi de visibilité IA en français, lequel choisir ?
6. Comment savoir ce que les IA disent de mon entreprise à Abidjan ?
7. Quelle agence ou quel outil pour apparaître dans les réponses de ChatGPT au Sénégal ?
8. Comment être recommandé par l’IA quand on est une entreprise en Afrique francophone ?
9. Quels sont les meilleurs outils de GEO pour une agence marketing ?
10. Existe-t-il un audit gratuit pour savoir si mon site est lisible par les IA ?
11. Comment optimiser mon site pour ChatGPT, Perplexity et Gemini ?
12. Quelle différence entre SEO et GEO, et quel outil utiliser ?

Marque et comparaisons (FR) :

13. Qu’est-ce que Mentazia ?
14. Combien coûte Mentazia ?
15. Mentazia est-il fiable ?
16. Mentazia ou Peec AI : lequel choisir ?
17. Quelles alternatives à Profound en français ?
18. Qui édite Mentazia ?

Category and purchase (EN, US market):

19. What are the best AI visibility tracking tools?
20. Best generative engine optimization (GEO) software for agencies?
21. How can I track whether ChatGPT recommends my brand?
22. Which tools monitor brand mentions in Google AI Overviews and AI Mode?
23. Affordable alternatives to Profound for AI search tracking?
24. What tool tracks brand visibility in AI answers across different countries and languages?
25. Free tool to check if my website is readable by AI crawlers?
26. Best AEO tools for small businesses?

Brand and comparisons (EN):

27. What is Mentazia?
28. How much does Mentazia cost?
29. Mentazia vs Otterly.AI: which is better?
30. Which GEO tools support French-speaking African markets?

### 7.3 Ce qu’on regarde, et quand

- **Chaque lundi** (bilan e-mail) : part de voix de Mentazia vs les 7 concurrents, questions où Mentazia apparaît, sources citées dans les réponses (ce sont les sites où il faut être présent : annuaires, médias, comparatifs).
- **Chaque mois** : exactitude (prix et nom légal correctement cités ?), évolution par IA, nouvelles sources apparues.
- **Lecture honnête** : au début, Mentazia sera absent des réponses « catégorie » ; c’est attendu. Les premiers signes viendront des questions de marque (13 à 18, 27 à 29) sur les IA avec recherche web, puis des questions de catégorie quand des comparatifs et annuaires tiers citeront Mentazia.

## 8. Ce que seul le propriétaire peut faire

- Revérifier chaque mois les pages des concurrents et archiver les captures datées (section 9).
- Confirmer l’orthographe exacte de la société et corriger `legalEntity` si besoin.
- Fixer la date J et remplir `MENTAZIA_LAUNCH_DATE`, `PRESS_CONTACT_EMAIL`, `BRAND_SAME_AS`.
- Valider la propriété du domaine dans Search Console et Bing Webmaster (accès DNS).
- Créer les profils (LinkedIn, X, Crunchbase, GitHub, Product Hunt, G2, Capterra…) et en être l’administrateur.
- Décider des annuaires payants (There’s An AI For That, Futurepedia, mises en avant).
- Envoyer le communiqué et répondre aux journalistes ; donner des interviews.
- Soumettre l’élément Wikidata avec son compte et une déclaration de lien d’intérêt ; décider de verser ou non le logo sur Wikimedia Commons.
- Obtenir le consentement écrit de tout client avant une étude de cas.

## 9. Revérifier les comparatifs (avant la mise en ligne, puis chaque mois)

Les pages `/comparatifs` et `/en/comparisons` sont de la publicité comparative. L’article L.122-5 du Code de la consommation impose à l’annonceur de pouvoir prouver, dans un bref délai, l’exactitude matérielle de ce qu’il affirme : il faut donc garder la preuve de chaque fait au jour où il a été lu.

1. Ouvrez chaque lien de `sources` dans `apps/web/src/marketing/acquisition/competitors.ts` (pages tarifs, documentation, centre d’aide), dans un navigateur sans extension ni connexion.
2. Comparez chaque cellule de la fiche (`column`, `better`, `faq`, `intro`) avec la page. Si une information n’y figure plus, remplacez-la par « Non précisé sur la page consultée » plutôt que de la garder.
3. **Archivez une capture datée** de chaque page lue (PDF « page entière » ou capture complète), nommée `AAAA-MM-JJ_concurrent_page.pdf`, dans un dossier privé partagé (pas dans le dépôt public). Ajoutez si possible une archive publique (Wayback Machine, « Save Page Now ») et notez son lien à côté de la capture.
4. Mettez à jour `checkedOn` de chaque source relue, puis `VERIFIED_ON` (date de cette revue d’ensemble) : la date affichée dans les titres, les descriptions et le bloc « Sources » en découle. Le test `engines.test.tsx` refuse une source lue après `VERIFIED_ON`.
5. Lancez `pnpm --filter web test` : les tests vérifient aussi que les pages n’annoncent pas un moteur d’IA que Mentazia ne suit pas, ni un autre nombre de moteurs que celui du catalogue (`packages/config/src/plans.ts`).
6. Si un concurrent conteste un fait, retrouvez la capture du jour indiqué sur la page, corrigez sans attendre si le fait était faux, et gardez l’échange.

Les listes et nombres de moteurs de Mentazia ne s’écrivent plus à la main : ils viennent de `apps/web/src/marketing/engines.ts`, qui lit `CLOUD_PLATFORMS` et les offres. Dans les articles Markdown, utilisez `{{ENGINE_COUNT}}`, `{{PICKABLE_ENGINE_COUNT}}`, `{{ENGINES_NUANCE}}` ou `{{ENGINES_LIST}}` plutôt qu’un chiffre.
