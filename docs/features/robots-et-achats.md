# Pages pour les robots d’IA et achats IA

Deux fonctionnalités : (A) une version Markdown des pages pour les assistants IA, dans l’extension WordPress et dans l’audit technique ; (B) le suivi des produits que les IA recommandent (« Achats IA »).

## 1. Ce que ça fait pour un client

### A. Version Markdown pour les robots d’IA (extension WordPress 1.2.0)

- Chaque article et page publié existe aussi en Markdown : même titre, chapô, contenu, tableaux, FAQ, auteur, date de mise à jour et adresse canonique, sans menus, scripts, publicités ni widgets. Le gain réel se mesure dans les réglages (voir plus bas).
- Adresses : la page suivie de `.md` (`/guide/` → `/guide.md`, l’accueil → `/index.md`), ou `?format=md`, ou l’en-tête `Accept: text/markdown`. Annoncée dans le `<head>` par `<link rel="alternate" type="text/markdown">` et listée dans `llms.txt` (les liens pointent vers les versions `.md`). `/llms-full.txt` (pages principales et derniers articles en entier, 500 Ko maximum) est facultatif.
- Option désactivée par défaut, avec avertissement : servir directement la version Markdown, à l’adresse de la page, aux robots de réponse (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User). Jamais à Googlebot, Bingbot ni aux autres moteurs, même si leur user-agent contient un de ces noms. Le texte de l’admin et le readme rappellent qu’elle doit rester une copie fidèle de la page, sinon c’est du cloaking au sens des règles de Google.
- Jamais servis : brouillons, contenus privés, protégés par mot de passe, marqués noindex dans Yoast SEO ou Rank Math, autres types de contenu que articles et pages (filtre `mentazia_geo_markdown_post_types`), et rien du tout tant que le site demande à ne pas être indexé.
- Réglages → Mentazia GEO : un bouton « Mesurer maintenant » compare, sur les 5 derniers contenus, le poids de la page HTML complète (chargée comme un visiteur) et de sa version Markdown, en octets et en tokens estimés (environ 4 caractères par token).
- Dans Mentazia, l’audit technique a un contrôle « Version Markdown pour les IA » (poids 2, ne fait jamais échouer : il passe ou avertit) : réussi si la page d’accueil annonce un `<link rel="alternate" type="text/markdown">` ou si `llms.txt` pointe vers des `.md`. La carte WordPress de l’audit le mentionne.

### B. Achats IA

- Nouvelle page « Achats IA » (barre latérale, après Citations). Une page à part plutôt qu’un onglet de Citations : les citations sont des sources, les produits sont des recommandations, avec leurs propres chiffres (prix, marchands).
- Pour chaque réponse suivie, Mentazia relève les produits recommandés : nom, marque, prix, devise, marchand, position, lien, et s’ils appartiennent à la marque, à un concurrent (noms, alias, domaines) ou à une autre marque.
- La page montre : part des réponses qui recommandent des produits, réponses citant un produit de la marque, part des marques (vous / chaque concurrent / autres), produits les plus recommandés (nombre de réponses, position moyenne, fourchette de prix, marchands), marchands (et si l’un d’eux est la marque ou un concurrent), évolution par jour ou par semaine, par IA, et les prompts qui déclenchent des produits. Période : 7, 30 ou 90 jours.
- État vide clair : « aucune réponse analysée » (avec bouton « Analyser maintenant »), ou « aucune recommandation d’achat » avec l’explication que c’est normal dans les services, le B2B ou les institutions, et l’idée d’ajouter des prompts d’intention d’achat.

## 2. Pour l’opérateur

- Migration : `packages/lib/src/db/migrations/0042_ai_shopping.sql` (tables `run_shopping` et `run_products`, RLS, cascade vers `brands` et `prompt_runs`). À renuméroter à l’intégration.
- Worker : file `derive-shopping`, planifiée toutes les 15 minutes ; elle lit les réponses des 90 derniers jours dont le texte est extrait et qui n’ont pas encore été lues avec le tampon courant (500 par marque et par passage). Le tampon change avec la version de l’extracteur (`SHOPPING_VERSION`) ou quand la marque, ses alias, domaines ou concurrents changent : les réponses sont alors relues.
- Variable facultative `CLORO_CHATGPT_SHOPPING=1` : demande à Cloro les cartes produits de ChatGPT (`include.shopping`, option payante chez Cloro). Sans elle, les produits de ChatGPT via Cloro sont lus dans le texte. AI Mode, Gemini et AI Overview les renvoient sans option.
- Formats lus (vérifiés dans la documentation officielle) :
  - Cloro ChatGPT : `shoppingCards[].products[]` et `inlineProducts[].product` (prix en texte « $329.99 », `merchants`, `offers[].merchant_name/price/brand`) ; les cartes gpt-6 de type `entity` ou `row` sont ignorées.
  - Cloro Google AI Mode et Gemini : `shoppingCards[]` et `inlineProducts[]` (`price: { value, currency, raw }`, `store`, `productLink`, et pour Gemini `brand`, `storeLink`).
  - Cloro AI Overview : `aioverview.inlineProducts[]`. Les `shoppingCards` de la page de résultats Google ne sont pas lues : ce ne sont pas des recommandations de l’IA.
  - DataForSEO (ChatGPT LLM Scraper) : éléments `chat_gpt_products` (`title`, `price`, `currency`, `merchants`, `url`, `rating.value`).
  - Autres fournisseurs (OpenAI, Anthropic, Mistral, OpenRouter, SearchApi, Oxylabs, Bright Data, Olostep) : pas de données produits documentées, lecture prudente du texte.
- Extension WordPress : rien à configurer. La version 1.2.0 se reconstruit avec `apps/web/scripts/build-wordpress-plugin.ts`. Après mise à jour, si le site utilise des permaliens personnalisés, aucune règle de réécriture n’est nécessaire (les `.md` sont résolus avant WordPress).

## 3. Texte marketing

FR — **Vos pages, lisibles par les IA.** L’extension Mentazia GEO publie une version Markdown de chaque page : le même contenu, sans menus ni scripts, bien plus léger à lire pour ChatGPT, Claude et Perplexity. **Achats IA :** voyez quels produits ChatGPT, Gemini et Google recommandent à vos clients, les vôtres ou ceux de vos concurrents, chez quels marchands et à quel prix.

EN — **Pages AI can read.** The Mentazia GEO plugin publishes a Markdown version of every page: the same content without menus or scripts, much lighter for ChatGPT, Claude and Perplexity to read. **AI Shopping:** see which products ChatGPT, Gemini and Google recommend to your customers, yours or your competitors’, at which merchants and at what price.

## 4. Limites honnêtes

- Aucun moteur ne s’est engagé à préférer les pages Markdown : c’est une pratique émergente (llms.txt, `text/markdown`), d’où le faible poids du contrôle d’audit. Le gain sûr est le poids (tokens) quand un assistant lit la page.
- L’option « servir aux robots IA » repose sur le user-agent, qui peut être imité (sans risque : le contenu est public) et que les CDN ou caches de pages peuvent ignorer. Les réponses sont marquées `Cache-Control: private`, `Vary: Accept, User-Agent` et `DONOTCACHEPAGE` (WP Super Cache, W3 Total Cache, WP Rocket, LiteSpeed), mais un cache placé devant WordPress qui ignore `Vary` peut servir l’une ou l’autre version : à vérifier sur chaque site avant d’activer l’option.
- La conversion Markdown part du contenu de l’article (`the_content`) : des blocs dessinés par le thème hors du contenu (encadré auteur, produits WooCommerce) n’y figurent pas. WooCommerce n’est pas couvert par défaut.
- À la désinstallation, les réglages Markdown sont effacés sur tous les sites d’un multisite ; les autres réglages de l’extension (code antérieur) ne le sont que sur le site principal.
- Achats IA : sans cartes produits du fournisseur, la lecture du texte est volontairement prudente (au moins deux produits avec un prix, confiance 0,5 à 0,75 affichée comme « lu dans le texte ») ; elle peut manquer des produits sans prix ou prendre un intitulé pour un produit. Les cartes ChatGPT via Cloro demandent l’option payante. Les prix « FCFA » sont gardés tels quels (XOF et XAF s’écrivent pareil) ; les fourchettes de prix ne comparent qu’une devise par produit.
- L’attribution se fait par la marque donnée par le fournisseur, puis le nom du produit, puis le domaine du lien : un produit dont le nom ne cite aucune marque connue est classé « autre marque ».
- Le relevé arrive au plus 15 minutes après le jugement d’une réponse ; l’historique de plus de 90 jours n’est pas relu.
