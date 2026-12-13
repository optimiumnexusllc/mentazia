# Contenus et demande réelle

## 1. Ce que fait la fonctionnalité (pour le client)

Une nouvelle page **Contenus** dans le menu de la marque, en quatre onglets.

- **À créer** : Mentazia repère ce qui manque pour être cité par les IA et propose les contenus à écrire :
  - une **page de réponse** pour chaque prompt où les IA citent vos concurrents mais pas vous (moins d’un quart des réponses pour vous, au moins un quart pour eux, sur 30 jours) ;
  - un **comparatif** quand la question compare des offres (« vs », « alternative », « Acme ou Rival ? ») ;
  - une **FAQ** qui regroupe les questions où vous êtes absent et les recherches que lancent les IA pour y répondre (« requêtes générées ») ;
  - la **mise à jour** des pages de votre site que les IA citent déjà ;
  - les idées « création » et « contenu existant » du rapport Opportunités.
  
  Chaque proposition indique pourquoi (part de réponses qui vous citent contre votre principal concurrent), les questions visées, les concurrents cités et la demande estimée. Vous pouvez aussi écrire votre propre sujet.
- **Brouillons** : un clic sur « Rédiger un brouillon » produit un texte en Markdown structuré, dans la langue de votre marché et le ton que vous avez choisi, avec une section « Questions fréquentes » prête pour les données structurées `FAQPage`. Le modèle n’a pas le droit d’inventer chiffres, prix, dates, témoignages ou récompenses : il laisse des passages « [à compléter] » et liste les **faits à vérifier** (tout chiffre présent dans le texte y est ajouté automatiquement). Vous éditez le texte avec un aperçu, changez son statut (brouillon, à relire, publié), le copiez, l’exportez en Markdown ou en HTML (avec le JSON-LD `FAQPage`), l’**envoyez en brouillon sur WordPress**, ou le confiez à l’équipe de l’Accompagnement GEO.
- **Demande** : pour chaque prompt suivi, les mots-clés qui le représentent et la demande mensuelle estimée : questions posées aux IA et recherches Google, avec la tendance sur 12 mois. La **recherche de prompts** propose de nouvelles questions à suivre, tirées de vos requêtes Search Console et Bing et des recherches lancées par les IA, sans doublon avec vos prompts, avec leur demande ; un clic les ajoute (dans la limite de votre offre).
- **Réglages** : la description de votre marque et le ton à employer, et la connexion WordPress.

La demande estimée apparaît aussi sur chaque prompt de la page **Visibilité** (« ≈ 1 200 / mois »), et la liste peut être triée par demande.

Le nombre de rédactions par mois dépend de l’offre (compteur visible sur la page) : Starter 5, Basic 15, Pro 40, Business 100 (offre sur mesure : comme Business). Une rédaction qui échoue n’est pas décomptée. Hors Mentazia Cloud (auto-hébergé), pas de limite.

## 2. Pour l’opérateur

### Variables d’environnement

| Variable | Rôle |
| --- | --- |
| `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` | Volumes de demande (déjà utilisées par Référencement). Sans elles, la page l’indique et la recherche de prompts fonctionne sans volumes. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENROUTER_API_KEY` / `MISTRAL_API_KEY`, ou `ONBOARDING_LLM_TARGET` | Modèle de rédaction (même fournisseur que l’onboarding et les Opportunités). `ONBOARDING_LLM_TARGET=stub:stub` produit des brouillons factices sans réseau (tests, démo). |
| `BETTER_AUTH_SECRET` | Chiffre l’identifiant et le mot de passe d’application WordPress (`sealSecret`). Le changer oblige les clients à les saisir de nouveau. |

### DataForSEO : points d’accès et coût

- Volumes IA : `POST /v3/ai_optimization/ai_keyword_data/keywords_search_volume/live` (AI Keyword Data). Estimés par DataForSEO à partir des « Autres questions posées » de Google, 12 mois d’historique. 0,01 $ par tâche + 0,0001 $ par mot-clé (le tarif double le 13 janvier 2027). Le produit « AI Optimization » doit être activé sur le compte (sinon : message « service non activé »). Tous les pays ne sont pas couverts : quand le marché ne l’est pas, seuls les volumes Google s’affichent.
- Volumes Google : `POST /v3/keywords_data/google_ads/search_volume/live`. 0,09 $ par tâche (jusqu’à 1 000 mots-clés), 12 requêtes par minute au maximum.
- Une marque de 100 prompts (≈ 300 mots-clés) coûte donc environ 0,13 $ par mois. Les volumes sont mis en cache un mois par mot-clé et par marché (table `keyword_volumes`), partagés entre marques. Au-delà de 1 000 mots-clés, ils sont demandés par lots de 1 000 (coûts et erreurs cumulés). Chaque source a sa propre date de fraîcheur (`ai_fetched_at`, `google_fetched_at`) : si l’une échoue, ses volumes en cache sont gardés et redemandés au prochain passage, sans toucher à l’autre.
- Le worker lance chaque nuit à 04:41 UTC la file `content-demand-refresh`, qui ne remesure que les marques dont la dernière mesure date de plus de 28 jours. Le bouton « Mesurer maintenant » est limité à une fois par heure et par marque ; « Chercher des idées » à une fois toutes les 10 minutes.

### Marché mesuré

`brandMarket(brandId)` (`packages/lib/src/content/market.ts`) prend aujourd’hui le pays et la langue choisis pour les positions (Référencement), sinon le pays déduit du domaine (.ci, .sn…), sinon la France. Quand `brands.aiCountry` / `brands.aiLanguage` existeront, il suffit de les lire en premier dans cette fonction.

### WordPress

Le client crée un mot de passe d’application dans WordPress (Comptes > Profil > Mots de passe d’application, WordPress 5.6+). Mentazia appelle l’API REST du cœur en Basic Auth, **HTTPS uniquement**, sans suivre les redirections (l’identifiant n’est jamais renvoyé ailleurs), et refuse les adresses privées :

- vérification : `GET /wp-json/wp/v2/users/me?context=edit` ;
- envoi : `POST /wp-json/wp/v2/posts` (ou `/pages`) avec `title`, `content` (HTML), `excerpt` (articles) et toujours `status: "draft"` ;
- renvoi : si le contenu a déjà été envoyé et est encore en brouillon (`draft`, `pending`, `auto-draft`), il est mis à jour (`POST /wp-json/wp/v2/posts/<id>`) ; s’il a été publié, Mentazia refuse de le modifier.

Le JSON-LD `FAQPage` est ajouté au contenu dans une balise `<script type="application/ld+json">`. WordPress la supprime si le compte n’a pas le droit `unfiltered_html` (auteurs, éditeurs sur un multisite) : utiliser alors un compte administrateur ou l’ajouter avec une extension SEO. Les sites qui bloquent l’API REST (extension de sécurité) répondent « API REST introuvable ».

### Accompagnement GEO

« Confier à l’Accompagnement GEO » liste les livrables « Rédaction de page » et « Réécriture de page » de la marque encore en cours (prévu, en cours, modifications demandées). Le brouillon est ajouté comme **commentaire client** sur le livrable (jusqu’à 20 000 caractères) et le lien est gardé sur le brouillon. Le champ « brouillon » du livrable reste écrit par l’équipe : rien de ce que le client approuve ne change sans elle. Pas de notification e-mail dédiée pour l’instant.

### Tables (migration `0042_content_demand`)

`keyword_volumes`, `prompt_demand`, `prompt_ideas`, `brand_content_settings`, `content_drafts`, `content_generations`.

## 3. Texte marketing

**FR** — Sachez ce que vos clients demandent vraiment aux IA, et écrivez ce qui vous fera citer. Mentazia estime la demande derrière chaque question suivie, propose les questions qui vous manquent, et rédige avec vous les pages, FAQ et comparatifs qui comblent vos absences, sans inventer un chiffre. Un clic, et le brouillon part sur votre WordPress.

**EN** — Know what your customers really ask AI, and write what gets you cited. Mentazia estimates the demand behind every tracked question, suggests the questions you’re missing, and drafts with you the pages, FAQs and comparisons that close your gaps, without inventing a single figure. One click, and the draft lands in your WordPress.

## 4. Limites honnêtes

- Les volumes sont des **estimations** de DataForSEO, pas des conversations réelles : les volumes « IA » sont extrapolés des questions Google « Autres questions posées », et beaucoup de questions longues ou locales n’ont pas de volume mesurable (affiché « — »). Les petits marchés africains sont souvent peu ou pas couverts.
- Les mots-clés d’un prompt sont extraits par règles (sans modèle) : c’est rapide et stable, mais parfois approximatif pour des questions très longues. La demande d’un prompt est celle de son mot-clé le plus fort, pas une somme.
- La recherche de prompts dépend des données disponibles : sans Search Console ni Bing reliés, elle ne s’appuie que sur les recherches lancées par les IA (moteurs qui les exposent). Sans modèle de langage configuré, les questions sont formulées par un gabarit simple.
- Les brouillons restent des brouillons : le modèle peut se tromper, mal comprendre l’offre, ou rester générique si la description de la marque est vide. Les faits à vérifier ne sont pas exhaustifs. Relecture humaine obligatoire.
- L’extrait du site est lu via Jina Reader puis directement ; un site qui bloque les robots donne un contexte plus pauvre.
- L’envoi WordPress ne gère ni images, ni catégories, ni étiquettes, ni extensions de constructeur de pages (le contenu arrive en HTML classique). Pas d’autres CMS pour l’instant (export HTML/Markdown à la place).
- Le compteur de rédactions est par organisation et par mois civil (UTC).
