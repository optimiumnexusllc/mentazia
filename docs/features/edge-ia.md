# Edge IA (Mentazia Edge)

## Ce que ça fait pour le client

Les robots des IA (GPTBot, ClaudeBot, PerplexityBot, OAI-SearchBot, Claude-User…) lisent mal les pages chargées de menus, de scripts et de bandeaux. Mentazia Edge place un **intercepteur** devant le site (sur le CDN ou le serveur web) qui :

- sert aux robots IA une **version Markdown propre** de chaque page importante, que le client a **validée** ;
- applique les éléments du **Kit GEO** (données structurées JSON-LD, FAQ visible, titres et descriptions, llms.txt, règles robots.txt, redirections) **sur n’importe quel site** — Shopify, Wix, Webflow, Squarespace, site sur mesure — et plus seulement WordPress ;
- remonte les **passages des robots IA** (même collecte que Trafic IA) et ce qu’il a servi.

Page **Edge IA** (section *Site et trafic*) :

1. **Installation** : le client choisit sa plateforme (Cloudflare Workers, Vercel/Next.js, Netlify, Fastly Compute, nginx, Caddy, Apache), crée son **jeton de site** (affiché à un administrateur, remplaçable) et copie l’intercepteur généré. Bouton **« Tester mon installation »** : Mentazia appelle le site comme un visiteur puis comme GPTBot demandant `text/markdown` (via `safeFetch`) et dit précisément ce qui marche (intercepteur présent, JSON-LD ajouté, lien Markdown, version IA servie, c’est bien la version validée, en-tête `Vary`, adresse `.md`, llms.txt). Le **dernier signal** de l’intercepteur (version, plateforme, dernière synchronisation) est affiché. Interrupteurs : servir ou non la version Markdown, **mettre en pause** (tout passe sans modification).
2. **Pages servies en version IA** : « Proposer mes pages importantes » (page d’accueil, puis pages qui font des impressions Google, puis sitemap ; 100 pages au plus), ajout d’une adresse à la main. Chaque page est lue (`safeFetch`, user-agent honnête `MentaziaEdge/1.0`), son contenu principal extrait (Readability) et mis en Markdown (titres, listes, tableaux, liens absolus), puis encadré par sa source et sa date, les **réponses FAQ approuvées du Kit** pour cette page et les **faits officiels** (Exactitude : tous sur la page d’accueil, les 5 « importants » ailleurs). **Rien n’est écrit par un modèle.** Chaque version est une **révision** (empreinte SHA-256, date de dernière modification du texte de la page, mots/faits/FAQ) qui **attend la validation d’un administrateur** : aperçu côte à côte « servie aujourd’hui / nouvelle version », **différences** ligne à ligne, boutons Valider, Refuser, Relire, Retirer. Les pages sont relues **chaque nuit** ; une page modifiée produit une nouvelle révision à valider, l’ancienne reste servie entre-temps. Une page dont le texte n’existe qu’en JavaScript est signalée (« trop peu de texte ») au lieu d’être inventée.
3. **Ce que l’intercepteur a servi** : pages Markdown servies et pages enrichies vues par des robots IA, sur 30 jours, par robot (comptes signalés par l’intercepteur, pas d’estimation).
4. **Kit GEO → canal « Mentazia Edge »** : dans le bouton *Appliquer* du Kit, le canal apparaît à côté de WordPress dès que l’intercepteur est installé (signal ou test réussi depuis moins de 7 jours) et sait faire ce type d’élément. Même flux qu’avec WordPress : aperçu, application, vérification sur la page publique, annulation, journal sur *Appliqué sur votre site*. Pas de brouillon avec Edge : une FAQ (contenu visible) exige « Publier » + la case de confirmation. L’intercepteur sert **la version appliquée** : un élément modifié ensuite dans le Kit ne change sur le site qu’après une nouvelle application.

### Politique anti-cloaking (affichée dans l’interface)

- La version IA est **la même information que la page** : son texte, mis en forme, plus les faits officiels et les FAQ validées. Rien n’est inventé ni réécrit.
- Elle est **publique** : la page la signale (`<link rel="alternate" type="text/markdown">` et en-tête `Link`) et chacun peut la lire à `/<page>.md` (`/index.md` pour l’accueil).
- JSON-LD, titres, descriptions et FAQ ajoutés le sont **pour tous les visiteurs** ; la FAQ est **visible** dans la page (fin de `<main>`) avec son balisage FAQPage, jamais l’un sans l’autre.
- **Googlebot, Bingbot, Applebot, YandexBot, Baiduspider, PetalBot et les navigateurs pilotés par une IA** (Google-Agent, Claude-Agent, Nova Act…) reçoivent la page HTML normale.
- Références : [Google — cloaking](https://developers.google.com/search/docs/essentials/spam-policies#cloaking), [Google — rendu dynamique](https://developers.google.com/search/docs/crawling-indexing/javascript/dynamic-rendering) (« contenu similaire » = pas de cloaking).

### Ce que fait chaque intercepteur

| Plateforme | Markdown aux IA + `.md` | JSON-LD | Titre/description | FAQ visible | llms.txt | robots.txt | Redirections | Collecte + signal |
|---|---|---|---|---|---|---|---|---|
| Cloudflare Workers (HTMLRewriter) | oui | oui | oui | oui (`<main>`, sinon fin de `<body>`) | oui | oui | oui | oui |
| Netlify Edge Functions | oui | oui | oui | oui | oui | oui | oui | oui |
| Fastly Compute (JS, `fastly:html-rewriter`) | oui | oui | oui | oui si la page a un `<main>` | oui | oui | oui | oui |
| Vercel / Next.js (`proxy.js` + composant) | oui | oui (composant `MentaziaJsonLd`) | non | non | oui | oui | oui | oui |
| nginx (proxy, 300 ms) | oui | non | non | non | oui | non | non | non (collecte par journaux) |
| Caddy / Apache (fichiers synchronisés) | oui | non | non | non | oui | non | non | signal du script |

Toutes **échouent ouvert** : délai de 300 ms au plus vers Mentazia, dernier manifeste gardé 24 h si Mentazia ne répond plus, toute erreur → page normale (`ctx.passThroughOnException()` sur Cloudflare, `onError: "bypass"` sur Netlify, `error_page … = @mentazia_origin` sur nginx, aucun appel réseau pendant la visite pour Caddy/Apache). Seuls `GET`/`HEAD` sont touchés. Les réponses Markdown et les pages qui en ont une portent `Vary: Accept, User-Agent` (fusionné avec le `Vary` existant). Le Markdown est mis en cache dans l’intercepteur par ETag ; le manifeste 60 s.

## Pour l’opérateur

- **Tables** (`packages/lib/src/db/schema-edge.ts`, migration `0047_edge.sql`) : `brand_edge_sites` (hash SHA-256 du jeton + copie scellée secret-box + indice, plateforme, pause, signal, dernier test, révision), `edge_pages`, `edge_page_revisions`, `edge_serve_daily`. Le canal `edge` réutilise `geo_kit_assets` (`applied_via = 'edge'`, version appliquée dans `revert_data.answer.payload`) et `apply_events`.
- **Point de service public** : `/api/edge/v1/{manifest,page,llms.txt,files.txt}` (GET/HEAD) et `/api/edge/v1/events` (POST), `apps/web/src/server/edge-route.ts`. Jeton `mze_` + 256 bits aléatoires en `Authorization: Bearer` (ou `X-Mentazia-Edge-Token`) ; recherche par hash ; un jeton ne lit que sa marque ; rien n’est servi si la marque est en pause, sans offre payante ou sans domaine vérifié. Limites en mémoire : 600 requêtes/adresse (10/s), 20 jetons faux/adresse, 3 000/site (25/s), 20 000 événements/site. ETag + `If-None-Match` → 304 ; `Cache-Control: private` (60 s manifeste, 300 s pages) ; `nosniff`, `X-Robots-Tag: noindex`.
- **Tâche** `edge-refresh` (worker, `apps/worker/src/jobs/edge-refresh.ts`) : chaque nuit à 03:41 UTC pour toutes les marques ; aussi envoyée par « Relire toutes les pages » (une par marque, `singletonKey`).
- **Variables** : aucune nouvelle. `APP_URL` construit l’adresse du point de service (`<APP_URL>/api/edge/v1`) écrite dans les intercepteurs ; `BETTER_AUTH_SECRET` scelle les jetons (le changer oblige à afficher/remplacer le jeton). Derrière Cloudflare, `TRUST_CLOUDFLARE=1` / `TRUSTED_PROXY_HOPS` comme pour la collecte.
- **Offres** : inclus dans toutes les offres payantes (`planKey` ≠ `free` et abonnement actif ou en grâce) ; toujours actif hors facturation cloud. Sans offre, le manifeste est `enabled: false` et l’intercepteur laisse tout passer.
- Après déploiement : régénérer le route tree (`/edge`, `/api/edge/v1/$`) et appliquer la migration.

## Texte marketing

**FR** — Mentazia Edge : la version IA de votre site, sur n’importe quelle plateforme. Un seul script sur Cloudflare, Vercel, Netlify, Fastly ou votre serveur sert à ChatGPT, Claude et Perplexity une version propre de vos pages, enrichie de vos faits officiels et de vos FAQ — que vous validez une à une — et applique automatiquement votre Kit GEO sur Shopify, Wix, Webflow ou un site sur mesure. Sans risque : si Mentazia ne répond pas en 300 ms, votre site s’affiche normalement. Inclus dès les offres payantes.

**EN** — Mentazia Edge: the AI version of your site, on any platform. One script on Cloudflare, Vercel, Netlify, Fastly or your own server serves ChatGPT, Claude and Perplexity a clean version of your pages, enriched with your official facts and FAQs — each one approved by you — and applies your GEO Kit automatically on Shopify, Wix, Webflow or a custom site. Risk-free: if Mentazia doesn’t answer within 300 ms, your site serves its normal page. Included in every paid plan.

## Limites honnêtes

- **Testé ici** : le Worker Cloudflare généré est exécuté dans Node avec un faux `fetch` et un HTMLRewriter de substitution (linkedom) — injection, Markdown aux IA, refus à Googlebot, `.md`, redirections, llms.txt, robots.txt, échec ouvert (Mentazia lent ou en panne), rapport après réponse. Les autres intercepteurs JS sont vérifiés comme JavaScript valide (`node --check`) et sur leurs garde-fous ; nginx, Caddy et Apache sur leur contenu (aucun serveur n’a tourné), le script de synchronisation avec `sh -n`. **Avant la mise en avant commerciale, installer chaque intercepteur sur un vrai compte** (Cloudflare, Netlify, Vercel, Fastly) et sur un nginx/Caddy/Apache réels.
- **Akamai EdgeWorkers** n’est pas proposé : sous-requêtes vers l’origine et délais non vérifiables sans compte ; utiliser la config nginx/Apache sur l’origine.
- Fastly : le programme demande à l’origine des pages non compressées pour pouvoir les réécrire (activer la compression Fastly pour `text/html`) ; la FAQ n’est insérée que si la page a un `<main>`. Le HTML Rewriter de Netlify vient d’un module tiers (`worker-tools/html-rewriter`) déclaré par import map, comme dans la doc Netlify.
- Next.js : le proxy ne peut pas modifier le corps des pages ; titres, descriptions et FAQ ne sont pas proposés par Edge sur cette plateforme. Le composant JSON-LD lit un en-tête posé par le proxy, ce qui rend le rendu de la mise en page dynamique.
- nginx : la configuration contient le jeton (fichier à garder privé) et demande de recopier dans `@mentazia_origin` ce que fait `location /`. Pas d’injection HTML, pas de signal (le test d’installation fait foi).
- Caddy/Apache : la version IA a jusqu’à 15 minutes de retard (cron) ; seules les adresses aux caractères simples (`A-Z a-z 0-9 / - _ . ~`) sont synchronisées.
- `Vary: User-Agent` peut réduire le taux de cache d’un CDN placé **devant** l’intercepteur ; il n’est ajouté qu’aux pages qui ont une version IA.
- La vérification « agent IA » se fait sur le user-agent (pas de DNS inverse à la périphérie) : un faux robot obtient la version Markdown, qui est de toute façon publique. Les statistiques de passages, elles, passent par la vérification habituelle de Trafic IA.
- Les pages construites uniquement en JavaScript n’ont pas de version IA (rien à lire sans navigateur).
- Limites de débit en mémoire (redémarrage = compteurs remis à zéro).
