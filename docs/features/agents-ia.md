# Prêt pour les agents IA : score, flux produits, Brand MCP

Trois onglets ajoutés à la page « Audit technique » (`site-audit?tab=agents|feed|mcp`) pour préparer une marque aux agents IA qui cherchent, comparent, achètent et réservent à la place de leurs utilisateurs (ChatGPT agent, Comet de Perplexity, Gemini / Google-Agent).

## 1. Ce que ça fait pour un client

### Prêt pour les agents IA (Agent Readiness Score)

Un score sur 100 (note A à E), calculé en lisant le site comme un agent qui n’exécute pas JavaScript (toutes les requêtes passent par `safeFetch`). Chaque contrôle est expliqué en français simple, avec l’action à faire. Les contrôles réservés aux boutiques (flux, fiches produits, UCP) ne comptent pas pour un site de services.

| Contrôle | Poids | Ce qui est mesuré |
| --- | --- | --- |
| Flux produits pour les IA | 15 | Part des produits du flux Mentazia valides selon la spécification OpenAI (≥ 90 % réussi, ≥ 50 % à améliorer). Boutiques seulement. |
| Fiches produits complètes | 15 | JSON-LD Product/Offer de 3 pages produits au plus : prix, devise, disponibilité, GTIN ou MPN, image, marque, `shippingDetails`, `hasMerchantReturnPolicy`. |
| Conditions lisibles sans JavaScript | 15 | Pages CGV, retours, livraison (boutique) ou CGV, tarifs (services) trouvées depuis l’accueil et contenant au moins 150 mots dans le HTML. |
| Formulaires utilisables par un agent | 10 | Champs avec étiquette (`<label for>`, label englobant, `aria-label`, `aria-labelledby`, `title`) et `autocomplete` sur les champs personnels (e-mail, téléphone, nom, adresse). Pages lues : accueil, contact, réservation, produits. |
| Pas de CAPTCHA bloquant | 15 | Heuristique décrite plus bas. |
| Agents IA autorisés | 10 | robots.txt pour `ChatGPT-User`, `Claude-User`, `Perplexity-User`, `Google-Agent` sur `/` et les pages clés (produit, réservation, tarifs). |
| llms.txt | 5 | Présent, titre `# …` en première ligne et au moins un lien Markdown. Ne fait qu’avertir. |
| Points d’accès pour agents annoncés | 5 | `/.well-known/ai-catalog.json` avec au moins une entrée, ou mention d’un MCP / NLWeb / `/ask` dans llms.txt. Ne fait qu’avertir. |
| Agents vérifiés (Web Bot Auth) | 5 | Protection anti-robots détectée par ses en-têtes (Cloudflare, Akamai, Vercel, DataDome, Imperva) et en-tête `Accept-Signature`. |
| Profil Universal Commerce Protocol | 5 | `/.well-known/ucp` avec `ucp.version`. Boutiques seulement, ne fait qu’avertir. |

Détection « boutique » : flux non vide, marqueurs Shopify ou WooCommerce, JSON-LD Product sur l’accueil, ou lien vers panier / commande.

Détection CAPTCHA (heuristique, documentée) :
- **page de défi** (échec) : en-tête `cf-mitigated: challenge`, ou réponse 403/429/503 contenant `_cf_chl_opt`, `cf-browser-verification`, « Just a moment », `captcha-delivery.com` (DataDome), `px-captcha` (HUMAN), « Pardon Our Interruption » ou « Incapsula incident » ;
- **widget bloquant** (à améliorer) : reCAPTCHA (`g-recaptcha`, `recaptcha/api.js`), hCaptcha ;
- **widget non bloquant** (signalé, réussi) : Cloudflare Turnstile, Friendly Captcha, qui laissent en général passer un agent vérifié sans énigme.

### Simulation d’un agent

L’utilisateur tape ce que cherche l’agent (« sac en wax », « chambre double »). Mentazia refait le trajet en HTTP : (1) trouver l’offre dans le flux, sinon par la recherche du site (formulaire de recherche, `/search?q=` Shopify, `/?s=` WordPress), sinon dans les liens de l’accueil ; (2) lire la page sans JavaScript (≥ 50 mots, pas de page de défi) ; (3) lire le prix (JSON-LD, sinon texte) ; (4) repérer le bouton d’achat ou de réservation (vrai formulaire, lien ou bouton dépendant de JavaScript) ; (5) vérifier les pages de conditions liées ; (6) ouvrir l’étape suivante si c’est un lien (panier, réservation) et y chercher un CAPTCHA. **Rien n’est envoyé** : aucun formulaire soumis, aucun ajout au panier. Rapport étape par étape et score.

### Flux produits pour les IA

- Sources : Shopify (`/products.json` public, une ligne par variante, devise lue dans `/meta.json`), WooCommerce (Store API publique `wp-json/wc/store/v1/products`, ou `?rest_route=` sans permaliens), pages du site (sitemap puis JSON-LD Product et ProductGroup, 60 pages au plus), ou fichier CSV (virgule, point-virgule ou tabulation ; colonnes anglaises ou françaises). « Détection automatique » essaie Shopify, WooCommerce, puis les pages.
- Ce qui manque est complété par les réglages : vendeur, pays, pays servis, devise, frais de livraison, retours, CGV, confidentialité.
- Validation champ par champ selon la spécification OpenAI, avec message clair par problème. Un produit avec une erreur (champ obligatoire absent, prix ou disponibilité invalide, identifiant en double) n’est pas publié. Un champ facultatif invalide (GTIN au mauvais chiffre de contrôle, prix promo supérieur au prix…) est retiré, pas le produit, comme la spécification l’indique.
- Adresses hébergées stables (jeton par marque, remplaçable) : `/api/feeds/<jeton>/products.jsonl`, `.json`, `.tsv` (spécification OpenAI) et `.xml` (RSS 2.0 Google Merchant). Le flux désactivé répond 404.
- Rafraîchi chaque nuit ; une source qui ne répond pas garde le flux précédent.
- Instructions de soumission : Business Hub de ChatGPT (URL hébergée) et Merchant Center (« Ajouter une URL de fichier », récupération quotidienne).
- Lien avec « Achats IA » : la carte « Vos produits recommandés par les IA » croise le flux avec les produits relevés dans les réponses suivies (30 jours) : même page, ou presque tous les mots du titre.

### Brand MCP

- Un serveur MCP public par marque, hébergé par Mentazia : `/api/brand-mcp/<jeton>`. Activation par la marque (désactivé par défaut), lecture seule, limité en débit, jeton aléatoire remplaçable. Désactivé ou jeton inconnu : 404 identique.
- Il ne publie que des informations vérifiées : faits de référence (page Exactitude), produits valides du flux publié, et un profil rempli par la marque (présentation, e-mail, téléphone, FAQ, points de vente et horaires, liens officiels).
- Outils : `get_brand_profile`, `search_products`, `get_product`, `list_locations`, `answer_question` (recherche par mots dans FAQ, faits, points de vente, produits ; aucune réponse générée).
- Point d’accès NLWeb : `/api/brand-mcp/<jeton>/ask` (POST au format v0.55, `GET ?query=` accepté), modes `list` et `summarize` (résumé = décompte, pas de texte généré), flux SSE sur demande.
- Fiche serveur (MCP Server Card) : `/api/brand-mcp/<jeton>/server-card`, avec ETag.
- À publier sur le site du client : `/.well-known/ai-catalog.json` (fourni prêt à copier) et une ligne pour `llms.txt`.
- Interface : interrupteur, éditeur du profil, adresses à copier, liste des outils tels qu’un agent les voit, et test intégré « Poser une question à votre MCP » qui passe par le même code de protocole (fonctionne même désactivé, rien n’est publié).

## 2. Pour l’opérateur

- Migration : `packages/lib/src/db/migrations/0045_agentic.sql` (tables `agent_settings`, `agent_feed_items`, `agent_reports`, RLS, cascade vers `brands`). À renuméroter à l’intégration.
- Aucune nouvelle variable d’environnement. Les adresses publiques sont construites depuis `APP_URL`, jamais depuis l’en-tête Host.
- Worker : file `agent-feeds`, planifiée à 04:17 UTC, rafraîchit les flux activés dont la source n’est pas un CSV.
- Limites de débit (en mémoire, par instance) : flux 120 lectures par heure et par jeton ; MCP et NLWeb 120 appels par minute et par jeton, 30 par minute et par adresse appelante (lue comme pour les autres routes publiques : `TRUSTED_PROXY_HOPS`, `TRUST_CLOUDFLARE`).
- Droits : tout membre de la marque peut lancer l’audit, la simulation et le test du MCP ; seul un administrateur de la marque modifie les réglages, publie le flux ou le MCP, et remplace un jeton.
- Les jetons sont gardés en clair (ils sont publics par nature : soumis à OpenAI ou Google, publiés dans `ai-catalog.json`) ; ils ne donnent accès qu’à ce que la marque a choisi de publier.

## 3. Veille et versions (décembre 2026, documentation officielle)

- **Spécification des flux produits OpenAI** (developers.openai.com/commerce/specs/file-upload/products). Champs obligatoires : `item_id`, `title`, `description`, `url`, `brand`, `seller_name`, `image_url`, `availability` (`in_stock`, `out_of_stock`, `pre_order`, `backorder`, `unknown`), `price` (`79.99 USD`), `target_countries`, `store_country`. Pas de numéro de version publié ; l’ancien format d’import est marqué « legacy ». Soumission : Business Hub de ChatGPT (chatgpt.com/business-hub), par envoi manuel, URL hébergée ou SFTP, en instantanés complets.
- **Agentic Commerce Protocol** (agenticcommerce.dev, Stripe, OpenAI et Meta). Dernière version de la spécification dans le dépôt : `2026-04-17` (checkout, panier et flux, paiement délégué, authentification déléguée, commandes et webhooks). Le paiement dans ChatGPT demande une intégration ACP côté marchand : hors du périmètre ici, d’où `is_eligible_checkout: false`.
- **Universal Commerce Protocol** (ucp.dev, Google avec Shopify, Etsy, Wayfair, Target, Walmart) : profil publié à `/.well-known/ucp`, version de la spécification `2026-08-25`. Le paiement UCP fonctionne dans AI Mode et l’application Gemini ; le transport MCP est en accès anticipé. **AP2** (Agent Payments Protocol) est présenté par Google comme la couche de paiement que UCP peut utiliser ; pas de statut de disponibilité publié.
- **Model Context Protocol** : version courante `2026-07-28` (sans état : plus d’`initialize` ni de session, `_meta` sur chaque requête, `server/discover` obligatoire, en-têtes `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`). Le SDK TypeScript du dépôt (1.32.2) ne parle que jusqu’à `2025-11-25`, d’où une implémentation écrite à la main, compatible avec les deux époques (« dual-era ») : `initialize` est servi sans session pour les clients `2025-03-26` à `2025-11-25`. Découverte : MCP Server Cards (SEP-2127, finale) et AI Catalog (`/.well-known/ai-catalog.json`, `specVersion` 1.0).
- **NLWeb** (github.com/nlweb-ai) : spécification v0.55, `POST /ask` et `POST /await` ; pas de mécanisme de découverte défini.
- **Web Bot Auth** : `draft-ietf-webbotauth-httpsig-protocol-01` (IETF, 29 octobre 2026, brouillon). ChatGPT agent signe avec `Signature-Agent: "https://chatgpt.com"` ; Google-Agent signe une partie de ses requêtes (`https://agent.bot.goog`, expérimental). La vérification se fait dans le CDN ou l’anti-bot du site, pas dans la page.
- **llms.txt** (llmstxt.org) : proposition, pas un standard.
- **Agents navigateurs** : ChatGPT agent (navigateur dans le cloud ; OpenAI distingue ses visites de ses robots OAI-SearchBot et ChatGPT-User), Google-Agent (agents hébergés par Google, « ignorent en général robots.txt » comme les autres récupérateurs déclenchés par l’utilisateur), Comet de Perplexity (navigateur de l’utilisateur ; nous n’avons pas trouvé de documentation officielle de Perplexity sur la façon de l’identifier). Les jetons robots.txt contrôlés ici expriment le souhait du site ; ils ne bloquent pas un agent qui ne les lit pas.

À surveiller : l’arrivée d’un `user-agent` ou d’une signature documentés pour Comet ; la généralisation de Web Bot Auth chez Google ; la sortie d’un SDK MCP qui parle `2026-07-28` (pour remplacer l’implémentation maison) ; l’évolution de l’AI Catalog et des Server Cards ; l’ouverture du paiement ACP et UCP hors des États-Unis et le support de XOF/XAF ; un champ ou une version explicite dans la spécification des flux OpenAI.

## 4. Texte marketing

FR — **Prêt pour les agents IA.** Demain, ChatGPT et Gemini achèteront et réserveront à la place de vos clients. Mentazia vérifie qu’un agent trouve vos offres, lit vos prix et vos conditions et peut commander chez vous, publie votre catalogue dans le format de ChatGPT et de Google, et donne aux agents vos informations vérifiées grâce à votre propre serveur MCP.

EN — **Ready for AI agents.** Soon ChatGPT and Gemini will buy and book on your customers’ behalf. Mentazia checks that an agent can find your offers, read your prices and terms and order from you, publishes your catalog in ChatGPT’s and Google’s format, and gives agents your verified information through your own MCP server.

## 5. Limites honnêtes

- Aucune exécution de JavaScript : un site entièrement rendu côté navigateur aura un score bas, même si un agent navigateur réel (qui exécute JavaScript) y arriverait. C’est un signal de fragilité, pas une preuve d’échec.
- La détection des CAPTCHA est heuristique (marqueurs connus dans le HTML et les en-têtes) ; une protection qui ne se déclenche qu’au moment du paiement ou selon la réputation de l’adresse n’est pas vue. Les requêtes de Mentazia ne sont pas signées : un site qui laisse passer les agents vérifiés peut quand même défier Mentazia.
- Web Bot Auth ne se mesure pas de l’extérieur : le contrôle repère la protection en place et conseille d’y autoriser les agents signés.
- Le flux n’active pas le paiement dans ChatGPT ni dans Google (ACP / UCP) : il sert la découverte et la recommandation. L’acceptation par OpenAI ou Google (pays, devises, catégories) reste leur décision ; la spécification OpenAI citait des envois standards en `US`.
- WooCommerce : les produits variables sont publiés une fois (pas une ligne par variation) ; la marque n’est lue que si l’extension Marques de WooCommerce l’expose. Shopify : `/products.json` peut être désactivé par la boutique. JSON-LD : 60 pages au plus.
- Le rapprochement « produits recommandés par les IA » se fait par page ou par titre : un nom très différent dans la réponse n’est pas rapproché.
- Le Brand MCP et NLWeb cherchent par mots (pas de recherche sémantique) et ne génèrent aucun texte : ils renvoient les entrées vérifiées. Les limites de débit sont en mémoire, par instance.
- Rien ne garantit qu’un assistant consulte le Brand MCP : la découverte par AI Catalog et Server Card est récente et peu d’agents la lisent aujourd’hui.
