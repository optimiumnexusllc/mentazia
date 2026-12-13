# Revenus IA : ce que l’IA rapporte

## 1. Ce que ça fait pour le client

La page « Revenus IA » (section Mesurer) répond à la question d’une direction : **combien de ventes les assistants IA nous apportent-ils, et est-ce que ça rapporte plus que ça ne coûte ?** Trois onglets :

- **Vue d’ensemble** (7, 30 ou 90 jours, comparés à la période précédente) :
  - tuiles : CA venu des IA, commandes, panier moyen, part des ventes en ligne venue des IA, ROI ;
  - graphique du CA venu des IA jour par jour, par assistant (ChatGPT, Perplexity, Gemini, Copilot, Claude, autres), avec le tableau des chiffres ;
  - **entonnoir par assistant** : visibilité dans les réponses suivies → visites envoyées → conversions → commandes → CA → panier moyen, et le CA de la période précédente ;
  - **premier contact IA** : commandes dont la première visite venait d’un assistant, et celles qu’une IA a commencées mais qu’un autre canal a conclues ;
  - **pages d’arrivée qui vendent**, avec les questions suivies dont les réponses IA citent ces pages (un lien, pas une attribution) ;
  - **estimations**, étiquetées comme telles avec leur méthode : valeur d’une citation, influence IA ;
  - notes de qualité : commandes vues deux fois comptées une fois, ventes GA4 non rapprochables écartées, taux de change utilisés.
- **Connexions** : l’état de chaque source (connectée, dernière donnée reçue) et un pas-à-pas pour chacune :
  - **Shopify** : un webhook de commandes à créer dans l’administration Shopify (création, mise à jour, remboursement), signé avec la clé de la boutique ;
  - **WooCommerce** : l’extension Mentazia GEO 1.4.0, une case à cocher ; pour une autre boutique (PrestaShop, sur mesure), la même API par un simple POST ;
  - **GA4** : la propriété déjà reliée dans Trafic IA, avec le CA e-commerce des sessions venues des IA.
- **Coûts et rapport** : devise du tableau, marge brute (facultative : le ROI est alors calculé sur la marge), coûts mensuels (abonnement Mentazia, accompagnement, contenus), taux de change saisis, et le **rapport mensuel « Ce que l’IA rapporte »** : une page PDF envoyée le 1er du mois aux destinataires choisis (téléchargeable à tout moment, essai envoyable à soi-même). La même section apparaît dans le rapport client existant dès qu’une source a des données.

Ce qui est compté :

- **Dernier clic IA** : la visite qui a précédé la commande venait d’un assistant (référent, `utm_source`, ou source de session GA4 ; pour Shopify aussi le nom du canal de vente quand la commande est passée dans un assistant).
- **Premier contact IA** : seulement quand la source le sait (parcours client Shopify si l’intégrateur le branche, cookies de session de WooCommerce, première source de l’utilisateur dans GA4).
- CA **net des remboursements**, compté le jour de la commande ; commandes en attente, annulées et de test exclues.
- **Une commande vue par plusieurs sources n’est comptée qu’une fois** : la boutique passe avant GA4 (rapprochement par l’identifiant de commande, son nom « #1001 » ou son numéro, hachés), et l’attribution de GA4 complète celle de la boutique quand celle-ci n’en a pas. Une vente GA4 sans identifiant de transaction est écartée dès qu’une boutique est connectée (elle pourrait être la même vente), et affichée à part.
- **Devises** : chaque montant est converti dans la devise du tableau avec un taux daté et sa source (parités fixes légales FCFA BCEAO/BEAC, franc comorien, escudo du Cap-Vert ; taux de référence BCE si l’opérateur l’active ; taux saisis par la marque, valables 92 jours). Sans taux, le montant reste dans sa devise, affiché à part (« 150 000 F CFA + 900 MAD »), et n’est jamais additionné.
- **ROI** = (CA ou marge − coût) ÷ coût, chaque mois de coût étant réparti au prorata des jours de la période. Pas de ROI tant qu’un mois de la période n’a pas de coût (les mois manquants sont nommés).
- **Valeur d’une citation** (estimation) : CA IA au dernier clic ÷ réponses suivies qui citent la marque sur la période (10 au moins). Dépend du nombre de questions suivies : à comparer d’une période à l’autre, pas entre marques.
- **Influence IA** (estimation) : CA hebdomadaire des canaux Direct et Organic Search de GA4 régressé sur la visibilité IA de la semaine, avec le numéro de semaine comme seconde variable pour retirer une tendance commune (croissance, saison). Affichée seulement avec 12 semaines au moins et un intervalle à 95 % du coefficient entièrement au-dessus de zéro ; sinon la page dit pourquoi rien n’est affiché. Présentée comme une corrélation, jamais comme une preuve.

Vie privée : **aucune donnée personnelle n’est stockée** (ni nom, ni e-mail, ni adresse, ni IP, ni contenu du panier). Une commande est gardée comme : source, empreintes de ses identifiants (SHA-256 avec l’identifiant de la marque), date, montant, devise, statut, assistant (dernier clic, premier contact), page d’arrivée sans paramètres, nature de la preuve d’attribution. Les remboursements : montant, devise, date.

## 2. Pour l’opérateur

- **Migration** : `packages/lib/src/db/migrations/0047_revenue.sql` (à renuméroter) : `revenue_settings`, `revenue_orders`, `revenue_refunds`, `revenue_costs`, `revenue_fx_rates` (globale, sans marque), `revenue_fx_manual`, `revenue_channel_daily`. Toutes en RLS, cascade sur `brands` (sauf `revenue_fx_rates`, qui n’appartient à aucune marque).
- **Variable d’environnement** (facultative) : `REVENUE_FX_SOURCE=ecb` pour télécharger chaque nuit les taux de référence de la BCE (`https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml`, sans clé). Sans elle : parités fixes et taux saisis seulement. Le dirham, le naira, le cedi… ne sont pas publiés par la BCE : la marque saisit un taux.
- GA4 réutilise `GOOGLE_SERVICE_ACCOUNT_JSON` et la propriété reliée dans Trafic IA (même contrôle de propriété du site). Trois appels `runReport` par marque et par nuit, 112 jours glissants, remplacés à chaque fois (GA4 révise les jours récents) : dimensions `date`, `transactionId`, `sessionSource`, `landingPage` / `firstUserSource` / `sessionDefaultChannelGroup` ; métriques `purchaseRevenue`, `transactions`, `sessions`. Devise lue dans `metadata.currencyCode`.
- **Worker** :
  - `revenue-nightly` (04:53 UTC, avec les autres synchronisations, désactivé en démo) : taux BCE si activés, puis CA GA4 des marques reliées ;
  - `revenue-reports` (toutes les heures, du 1er au 3 du mois ; demande `RESEND_API_KEY` et `RESEND_FROM_EMAIL`, éteint en démo et en marque blanche comme les rapports clients) : rapport du mois écoulé aux destinataires de chaque marque, une fois par mois (`report_last_month`). Lien de désinscription commun avec le rapport client.
- **Points d’entrée publics** (sans session) :
  - `POST /api/revenue/shopify/$token` : adresse propre à la marque (`mzr_` + 24 octets aléatoires), **et** signature `X-Shopify-Hmac-Sha256` (HMAC-SHA256 base64 du corps brut, octet pour octet, comparaison à temps constant) avec la clé saisie par la marque (scellée par secret-box). Sujets lus : `orders/create`, `orders/updated`, `orders/paid`, `orders/cancelled`, `refunds/create` ; les autres sont acquittés et ignorés. La boutique (`X-Shopify-Shop-Domain`) de la première livraison valide est épinglée : une autre boutique reçoit 409. Une mise à jour plus ancienne que l’état connu (`updated_at`) ne l’écrase pas ; un remboursement n’est compté qu’une fois. 2 Mo au plus ; limites en mémoire : 120 requêtes en rafale par adresse (2/s), 600 par adresse de webhook (5/s), 20 signatures fausses par adresse (puis 0,1/s). Réponses : 200, 401 (signature, pas de clé), 404 (adresse inconnue), 409, 413, 429.
  - `POST /api/collect/v1/orders` : l’API de collecte existante, **clé secrète uniquement** (`Authorization: Bearer mzk_…`, l’identifiant public du script est refusé), `{ "orders": [...] }`, 200 commandes et 1 Mo au plus. Chaque commande : `id`, `number?`, `created`, `updated?`, `total`, `refunded?`, `currency`, `status` (statuts WooCommerce), `last?` / `first?` = `{ referrer?, utm?, landing? }`. Renvoyer une commande la met à jour. Réponse `202 { accepted, rejected }`.
- **Page** : `apps/web/src/routes/_authed/app/org/$org/brand/$brand/revenue.tsx` ; fonctions serveur `apps/web/src/server/revenue-fn.ts` (lecture : membres ; clé Shopify, devise, coûts, taux, destinataires : administrateurs de l’organisation). PDF : `GET /api/revenue-report/$brandId?lang=fr|en` (session).
- **API v1** : `GET /api/v1/brands/{brandId}/revenue?days=7|30|90` (portée `read`), documentée dans `packages/api-spec/src/openapi.json` (`BrandRevenue`).
- **Extension WordPress 1.4.0** : nouvelle classe `includes/class-orders.php`, table `{prefix}mentazia_geo_orders` (une ligne par commande, remplacée par son état le plus récent ; 2 000 au plus), méta de commande `_mentazia_first_touch`, tâche `mentazia_geo_orders_send` (toutes les heures, plus un envoi une minute après chaque commande), option `send_orders` (case dans la section « Trafic IA », grisée sans WooCommerce). Crochets : `woocommerce_checkout_order_created`, `woocommerce_store_api_checkout_order_processed`, `woocommerce_order_status_changed`, `woocommerce_order_refunded`. Le dernier contact vient des métas d’attribution de WooCommerce (`_wc_order_attribution_referrer`, `_utm_source`, `_session_entry`), le premier des cookies `sbjs_first` / `sbjs_first_add` de WooCommerce (texte ou base64), lus une fois au paiement et gardés sur la commande. Seuls l’origine du référent, `utm_source` et le chemin de la page sont envoyés. Désinstallation : table, options, tâche et méta supprimées. Tests : `php integrations/wordpress/tests/run.php` et `php integrations/wordpress/tests/ai-traffic/run.php` (file d’attente sur une vraie base SQLite).
- **Brancher le connecteur Shopify** (construit en parallèle) : le webhook fonctionne seul. Quand le connecteur est installé :
  1. il peut créer les abonnements `orders/create`, `orders/updated`, `refunds/create` vers `${APP_URL}/api/revenue/shopify/${revenue_settings.webhook_token}` (lire ou créer la ligne avec `revenueSettingsFor(brandId)`) et enregistrer comme clé de signature le *client secret* de l’application (`setShopifySecret(brandId, secret)`, qui change aussi l’adresse : la lire après) ; les webhooks créés par une application sont signés avec ce secret ;
  2. avec son jeton (portée `read_orders`), il peut enrichir chaque commande du **parcours client** : `fetchCustomerJourney(shop, token, orderId)` puis `journeyTouches(summary)` (attendre `ready: true`), et passer le résultat en second argument de `shopifyOrderDraft(order, journey)` avant `upsertOrder` (tout est dans `@workspace/lib/revenue`). Le premier contact connu n’est jamais effacé par une livraison qui ne le porte pas.

## 3. Texte marketing

**FR** — *Ce que l’IA vous rapporte, en francs CFA comme en euros.* Mentazia relie vos ventes réelles Shopify, WooCommerce et GA4 aux assistants qui vous ont amené le client (ChatGPT, Perplexity, Gemini, Copilot, Claude), de la visibilité dans leurs réponses jusqu’au panier moyen, compte chaque commande une seule fois, convertit les devises avec des taux datés et calcule votre ROI. Chaque mois, une page claire pour la direction. Sans aucune donnée personnelle de vos clients.

**EN** — *What AI brings you, in CFA francs as in euros.* Mentazia ties your real Shopify, WooCommerce and GA4 sales to the assistants that brought the customer (ChatGPT, Perplexity, Gemini, Copilot, Claude), from visibility in their answers to average order value, counts each order once, converts currencies with dated rates and computes your ROI. Every month, one clear page for management. Without any personal data about your customers.

## 4. Limites honnêtes

- **C’est un minimum** : beaucoup d’assistants n’envoient pas de référent (applis mobiles, lien copié, réponse lue sans clic). Ces ventes tombent en « direct » ; seule l’estimation d’influence tente d’en dire quelque chose, et seulement quand le lien est net.
- Shopify : `landing_site` et `referring_site` décrivent la visite qui a mené à la commande ; Shopify ne les remplit pas toujours (commandes manuelles, certains canaux). Le parcours complet (`customerJourneySummary`, GraphQL Admin) demande un jeton `read_orders` : il n’est utilisé que si le connecteur Shopify le fournit. Le « premier contact » Shopify n’existe donc qu’avec ce connecteur.
- Shopify supprime un abonnement webhook après des échecs répétés : une clé mal collée (401) finit par le désactiver ; l’état de la source le signale (« signature invalide »).
- WooCommerce : le premier contact vient des cookies de session de WooCommerce (`sbjs_first`), donc d’une seule session de navigation ; si l’attribution des commandes de WooCommerce est désactivée ou refusée par le bandeau de consentement, il n’y a ni premier ni dernier contact (la commande compte quand même dans le CA total de la boutique).
- GA4 : `purchaseRevenue` est déjà net des remboursements et dépend du balisage `purchase` (avec `transaction_id`) ; les seuils de confidentialité de GA4 peuvent masquer de petites lignes. La devise est celle de la propriété.
- Une vente GA4 sans identifiant de transaction ne peut pas être rapprochée d’une commande de la boutique : elle est écartée dès qu’une boutique est connectée.
- Les remboursements réduisent le CA du jour de la commande, pas du jour du remboursement.
- Les visites viennent de la collecte (extension, script, journaux) si elle a des données sur la période, sinon des sessions GA4, jamais des deux additionnées.
- Les pages d’arrivée sont reliées aux questions suivies qui les citent : c’est un indice de ce qui fait venir, pas une attribution par question.
- Les parités fixes (FCFA, KMF, CVE) sont utilisées sans source configurée parce qu’elles sont fixées par traité ; tout autre taux doit être daté (BCE, 7 jours au plus ; saisi, 92 jours au plus).
- Les limites de débit des points d’entrée sont en mémoire, par instance.
- La désinscription du rapport mensuel vaut aussi pour le rapport client de la même marque (liste commune).
