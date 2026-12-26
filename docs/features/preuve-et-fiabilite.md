# Preuve et fiabilité

Banc d’essai des intégrations, page d’état et alerte quotidienne, tests de contrat des API externes, études de cas avant/après avec accord du client, baromètre public de la visibilité IA et page Méthodologie.

## 1. Pour le client, en français simple

- **Études de cas** : depuis la page « Étude de cas » de sa marque (section Rapports), un administrateur de la marque peut autoriser Mentazia à publier ses résultats, **sous son nom** ou **de façon anonyme** avec une description de son choix (« Une banque d’Afrique de l’Ouest »). Le texte exact de l’accord est affiché et conservé. L’accord se retire en un clic : l’étude disparaît alors immédiatement du site. Changer ses conditions (nommé → anonyme, autre description) retire aussi l’étude publiée jusqu’à une nouvelle relecture.
- Une étude compare deux périodes de même durée (28 jours par défaut) : avant la première action appliquée du Kit GEO, et les derniers jours. Elle montre la visibilité dans les réponses IA avec son **intervalle de confiance à 95 %** et un **test de significativité** (question par question, voir Limites), la part de voix face aux concurrents, le rang moyen, les citations du site, les visites et conversions venues des IA et les sessions GA4 **seulement si elles étaient mesurées sur les deux périodes**, les actions appliquées avec leurs dates, un graphique hebdomadaire, et la source de chaque chiffre. Seuls les moteurs suivis sur les deux périodes sont comparés (les autres sont nommés comme exclus), et seulement sur les questions relevées sur les deux périodes : une question ajoutée après la première action ne fausse pas la comparaison. Sans au moins 60 réponses par période et 5 questions communes, l’étude dit « données insuffisantes » et ne peut pas être publiée. Si l’écart reste dans la marge de variation, elle le dit au lieu de titrer sur un progrès. Elle ne contient ni texte de question, ni nom de concurrent, ni donnée personnelle : chaque action porte un intitulé fixe (titre de la recommandation du Kit, ou type de changement comme « FAQ publiée sur le site »), jamais le titre libre de la page ou du contenu appliqué. Elle se télécharge en PDF.
- **Pages publiques** : `/etudes-de-cas` (et `/en/case-studies`), `/etudes-de-cas/<adresse>`, `/methodologie` (`/en/methodology`, avec une petite calculette d’incertitude interactive) et `/barometre` (`/en/ai-barometer`). Les liens sont ajoutés au pied de page du site vitrine (colonne Ressources).
- **Baromètre de la visibilité IA** : chaque mois, des questions publiques par secteur et par pays (Afrique francophone d’abord), posées à chaque moteur configuré ; classement des marques citées avec intervalle de confiance, nombre de réponses, part lue sans localisation, mois précédents. Aucune donnée de client n’y entre.

## 2. Pour l’opérateur

### Première mise en production : lancer le smoke, lire le rapport, corriger

1. Remplir le `.env` avec les vraies clés (`sudo ./deploy/mentazia.sh config`).
2. Lancer `sudo ./deploy/mentazia.sh smoke`. Le script construit l’image outils, puis teste chaque intégration **en lecture seule** : aucun e-mail envoyé, aucun paiement, aucune écriture chez les fournisseurs. Les fournisseurs IA de `SCRAPE_TARGETS` reçoivent **une** question courte chacun (quelques centimes ; plusieurs minutes pour les moteurs lus en direct). Pour éviter tout coût : `smoke --free`.
3. Lire le rapport : une ligne par intégration, `OK`, `ATTENTION` (joignable mais à surveiller : solde bas, clé webhook absente…), `KO` (avec le message d’erreur du fournisseur, secrets masqués) ou `NON CONFIGURÉ` (variable absente, sans échec). La durée et « format OK » / « FORMAT CHANGÉ » suivent : un format changé signifie que le fournisseur a modifié sa réponse et que le code doit être adapté.
4. Corriger, puis relancer seulement l’intégration concernée : `smoke --provider stripe` (noms : `--list`). Codes de sortie : 0 aucune intégration configurée en échec, 1 au moins une en échec, 2 arguments invalides. `smoke --json` donne le rapport JSON (pour un script ou un ticket).
5. Corrections les plus fréquentes :
   - Stripe « prix absents » : `sudo ./deploy/mentazia.sh stripe-setup`.
   - Resend « domaine non vérifié » : ajouter les enregistrements DNS du domaine de `RESEND_FROM_EMAIL` dans Resend.
   - Google « API … has not been used in project » : activer dans Google Cloud l’API Search Console, l’API Google Analytics Admin et l’API Google Analytics Data pour le projet du compte de service. « 0 propriété » n’est pas une erreur : aucun client n’a encore ajouté le compte de service.
   - DataForSEO `40100` : identifiants ; `40204` : produit non activé ; `40200`/`40210` : solde.
   - Annuaires Web Bot Auth / plages IP / DNS en KO : le serveur ne sort pas vers Internet (pare-feu sortant, DNS).

Hors Docker (poste de l’opérateur) : `pnpm --filter @workspace/deployment smoke` lit le `.env` à la racine du dépôt.

Chaque exécution (commande, tâche quotidienne, page d’admin) est enregistrée et visible dans **/admin/integrations** (dernier état par intégration, 14 derniers essais en icônes, historique des 30 derniers avec le JSON téléchargeable). La page permet de relancer les essais gratuits, ou les essais IA payants après confirmation.

### Ce qui est testé

| Essai | Appel | Coût |
| --- | --- | --- |
| `provider:<id>` pour chaque fournisseur de `SCRAPE_TARGETS` | une question courte via `provider.run`, texte relu par l’extraction de l’application | payant, sur demande |
| `cloro` | `GET /v1/credits` | gratuit |
| `dataforseo` | `GET /v3/appendix/user_data` (solde) | gratuit |
| `google-search-console` | `sites.list` | gratuit |
| `google-analytics` | Admin API `accountSummaries.list` | gratuit |
| `bing-webmaster` | `GetUserSites` avec `BING_WEBMASTER_API_KEY` (facultatif) | gratuit |
| `bots:signatures` | annuaires `/.well-known/http-message-signatures-directory` du catalogue (un annuaire sans clé est un avertissement, pas une panne) | gratuit |
| `bots:ip-ranges` | toutes les listes d’adresses officielles du catalogue | gratuit |
| `network:dns` | résolution directe et inverse (Googlebot) | gratuit |
| `resend` | `domains.list`, domaine de `RESEND_FROM_EMAIL` vérifié | gratuit |
| `stripe` | `prices.list` par clés de recherche du catalogue | gratuit |

### Alerte quotidienne

Tâche worker `integration-checks`, chaque jour à 06:41 UTC, essais gratuits seulement. Si une intégration tombe, un e-mail part à `OPERATOR_ALERT_EMAIL`, sinon à tous les administrateurs de l’instance (Resend requis). Une panne n’est signalée qu’une fois, mais tant qu’aucun e-mail n’a pu partir à son sujet (Resend absent ou en échec), elle est signalée de nouveau à l’essai suivant.

### Études de cas

Page **/admin/case-studies** : marques ayant donné leur accord, bouton « Générer l’étude » (date de la première action facultative, sinon la première action appliquée du Kit ; 14 à 90 jours par période), aperçu, PDF, « Publier » (refusé sans accord, si les conditions ont changé, si les données sont insuffisantes, ou si un texte de l’étude contient le nom ou le site de la marque anonyme, ou le nom, une variante ou le site d’un concurrent suivi), « Retirer du site ». Les chiffres sont figés à la génération. Une étude déjà publiée est relue à chaque affichage : un intitulé d’action libre enregistré par une ancienne version est remplacé par un intitulé générique, et une étude qui nommerait encore la marque anonyme ou un concurrent est retirée du site automatiquement (à régénérer). Le PDF public n’est pas mis en cache, pour disparaître dès le retrait.

### Baromètre

Désactivé par défaut : la page publique dit alors que le baromètre est en préparation, sans promettre de relevés mensuels (les éditions déjà publiées restent affichées). `BAROMETER_ENABLED=1`, puis créer les panels dans **/admin/barometer** (secteur FR/EN, pays ISO, langue, jusqu’à 30 questions neutres, jusqu’à 30 marques avec variantes). Tâche worker `barometer` les cinq premiers jours de chaque mois à 05:23 UTC : le premier jour relève tout, les suivants reprennent ce qui a échoué ou dépassé le budget (une lecture échouée est redemandée et remplace l’échec, sans doublon). Budget global `BAROMETER_MAX_CALLS_PER_MONTH` (défaut 300 requêtes, tous panels confondus, chaque nouvel essai compté). Un mois n’est publié qu’à partir de 30 réponses lues. Réponses brutes conservées 13 mois pour la traçabilité.

### Variables d’environnement

| Variable | Rôle |
| --- | --- |
| `OPERATOR_ALERT_EMAIL` | destinataires de l’alerte (virgules) ; vide = administrateurs de l’instance |
| `BING_WEBMASTER_API_KEY` | facultatif : clé Bing de l’opérateur pour tester l’API Bing |
| `INTEGRATION_CHECKS_DISABLED` | `1` coupe la tâche quotidienne |
| `BAROMETER_ENABLED` | `1` active le baromètre |
| `BAROMETER_TARGETS` | moteurs du baromètre, format `SCRAPE_TARGETS` ; vide = `SCRAPE_TARGETS` |
| `BAROMETER_MAX_CALLS_PER_MONTH` | plafond mensuel de requêtes (défaut 300) |

Tables : `integration_check_runs`, `case_study_consents`, `case_studies`, `barometer_panels`, `barometer_answers`, `barometer_snapshots` (migration `0047_proof.sql`).

### Écarts trouvés entre le code et la documentation officielle (corrigés)

1. **Stripe** (`docs.stripe.com/api/prices/list`) : `lookup_keys` accepte **au plus 10 clés**. `scripts/bootstrap-stripe.ts` en envoyait 12 (5 offres × 2 périodes + l’option premium × 2) : `stripe-setup` échouait. Les clés sont désormais demandées par lots de 10 (`billing/catalog.ts`), aussi pour le smoke.
2. **DataForSEO** (`docs.dataforseo.com/v3/appendix/errors/`) : toute la plage 401xx était lue comme « identifiants refusés », alors que 40101 (panne du moteur), 40102 (aucun résultat), 40103, 40105–40107 n’ont rien à voir ; toute la plage 402xx était lue comme « solde épuisé », alors que 40202, 40205, 40206, 40209 sont des limites de débit, 40203 la limite de coût journalière, 40201 un compte suspendu, 40207 une IP non autorisée. Les clients voyaient « crédit épuisé » pour une simple limite de débit. Classement refait code par code.
3. **DataForSEO 40102 « No Search Results »** faisait échouer le relevé de positions d’un mot-clé sans page de résultats ; c’est maintenant une page vide.
4. **Web Bot Auth** (`draft-meunier-http-message-signatures-directory`, annexe A.1) : l’exemple de l’annuaire déclare un `kid` différent de l’empreinte RFC 7638 que le code utilisait seule ; une signature nommant la clé par ce `kid` restait « non vérifiée ». Les clés sont désormais reconnues sous les deux noms.

Vérifiés conformes, sans changement : Search Console (`type` et non `searchType`, désormais obsolète ; 25 000 lignes par page au maximum ; verdict `PARTIAL` « réservé, plus utilisé »), inspection d’URL (énumérations, `lastCrawlTime` RFC 3339), GA4 Data (`limit` en chaîne int64, `date` en AAAAMMJJ, `keyEvents`, `totalRevenue`), GA4 Admin (`dataStreams`, `accountSummaries`), Bing Webmaster (champs des classes Site, QueryStats, CrawlStats, LinkCounts, UrlInfo), Cloro (statuts QUEUED/PROCESSING/COMPLETED/FAILED, pays en tableau de codes, champs `sources` et `citationPills`), Resend (statuts de domaine), listes IP d’OpenAI, Google, Anthropic et Amazon, codes IndexNow.

Remarques non corrigées : Cloro ne documente pas la réponse HTTP 204 que le code tolère pendant l’attente (sans effet) ; les champs `nbf`/`exp` des clés d’annuaire ne sont pas normatifs dans le brouillon et restent ignorés ; Search Console propose un `scope: generativeAi` (performances dans les réponses IA de Google, sans position) qui pourrait alimenter une future fonctionnalité.

Exemples de réponses officielles et tests : `packages/lib/src/test/contracts/` (chaque exemple cite son URL).

## 3. Texte marketing

**FR** — Des chiffres que vous pouvez vérifier. Mentazia publie sa méthode de mesure, affiche la marge d’incertitude de chaque taux et ne parle de progrès que lorsqu’il dépasse la variation naturelle des réponses IA. Nos études de cas sont tirées des vrais relevés de nos clients, avec leur accord écrit, nommées ou anonymisées — jamais inventées. Et chaque mois, notre baromètre public montre quelles marques les IA citent, secteur par secteur, en Afrique francophone.

**EN** — Figures you can check. Mentazia publishes how it measures, shows the margin of uncertainty of every rate and only speaks of progress when it beats the natural variation of AI answers. Our case studies come from our customers’ real readings, with their written consent, named or anonymized — never made up. And every month our public barometer shows which brands AI name, sector by sector, in French-speaking Africa.

## 4. Limites honnêtes

- Le smoke ne peut pas tester sans clé : une intégration « non configurée » n’est ni bonne ni mauvaise. Bing n’est testé qu’avec une clé de l’opérateur (les clients ont chacun la leur ; Mentazia n’utilise pas leurs clés pour ce test).
- Les essais des fournisseurs IA coûtent une requête chacun et ne tournent que sur demande ; la tâche quotidienne ne les fait pas : une panne d’un fournisseur IA se voit d’abord dans les échecs de relevés (journal, Sentry) et non par l’alerte.
- Les formats des fournisseurs IA (OpenAI, Anthropic, Mistral, OpenRouter, SearchApi, Olostep, Bright Data, Oxylabs, DataForSEO LLM) ne sont pas revérifiés ici contre leur documentation : ils restent couverts par leurs tests existants ; le smoke vérifie seulement qu’une réponse réelle donne un texte lisible.
- Les exemples Bing sont construits à partir des listes de champs de la référence .NET (Microsoft ne publie pas d’exemple JSON) ; l’exemple de recherche Google avec AI Overview suit le tableau des champs de DataForSEO.
- Étude de cas : un avant/après montre une évolution, pas une causalité ; d’autres facteurs (saison, actualité, mise à jour d’un modèle) peuvent jouer, et le texte le dit quand l’écart n’est pas significatif. Les réponses à une même question se ressemblent : l’unité de comparaison est donc la question, pas la réponse. L’écart avant/après est testé question par question (test apparié, variance robuste par question, loi de Student à « nombre de questions − 1 » degrés de liberté, jamais plus confiant qu’un test sur des réponses indépendantes) ; l’intervalle de chaque période est un intervalle de Wilson sur un effectif réduit de l’effet de grappe estimé entre questions. Avec peu de questions (5 à 10), le test reste prudent et un vrai progrès peut ne pas être déclaré significatif. Les questions activées aujourd’hui et relevées sur les deux périodes, et les moteurs suivis sur les deux périodes, sont seuls comparés. Le contrôle des noms à la publication repose sur le nom, les variantes et les sites enregistrés : un surnom inconnu de Mentazia ne serait pas repéré. La part de voix compte tous les concurrents suivis (le tableau de bord n’en montre que huit).
- Baromètre : repérage des marques par leur nom et leurs variantes (mots entiers), sans le modèle de lecture utilisé pour les clients : un homonyme peut être compté. Une seule réponse par question, moteur et mois : avec 20 questions et 2 moteurs, l’intervalle reste large (environ ± 15 points), ce que la page affiche. Les fournisseurs ne localisent pas tous les pays ; la part lue sans localisation est indiquée. Les adresses des études publiées ne sont pas encore dans le sitemap.
- Les limites de débit et le verrou « un essai à la fois » de la page d’admin sont en mémoire, par instance.
