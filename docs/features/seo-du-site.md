# SEO technique du site public

## Ce que cela apporte

Le site mentazia.com (français sans préfixe, anglais sous `/en`) est lisible tel quel par Google, Bing et les moteurs IA, et rapide sur mobile :

- **Pages de contenu sans JavaScript.** Accueil, fonctionnalités, guide, secteurs, villes, glossaire, à propos, comment ça marche, études de cas, baromètre, comparatifs, pays, cas d’usage, presse et articles sont rendus côté serveur puis envoyés sans le moteur React de l’application (menus et FAQ sont des `<details>` natifs). Les pages qui ont besoin de JavaScript le déclarent avec `interactive: true` dans leur head : tarifs (devise), accompagnement (formulaire), audit et test IA (formulaires), méthodologie (calculateur), une étude de cas (graphique), index des ressources (filtre).
- **Métadonnées complètes** : title et description uniques, canonical, hreflang `fr`/`en`/`x-default` réciproques, Open Graph et Twitter, et une **image de partage dessinée pour chaque page** (`/og/<chemin>.png`, avec `@workspace/og`).
- **Données structurées** (JSON-LD) : Organization (logo servi par le site, `sameAs` via `BRAND_SAME_AS`), WebSite, WebPage, SoftwareApplication avec les prix réels des offres, BreadcrumbList là où le fil d’Ariane est affiché, FAQPage là où la FAQ est affichée, DefinedTerm pour le glossaire, Article pour le guide, les études de cas et les ressources (`articleLd()`), Service.
- **Sitemap** avec `lastmod` par URL (articles : date de mise à jour de l’article ; pages : `PAGE_UPDATED` dans `feeds.ts`) et alternates hreflang ; études de cas publiées incluses.
- **Codes HTTP propres** : variantes avec slash final ou majuscules → 301 vers l’adresse unique ; page inconnue du site → vraie 404 sur le site (plus de redirection vers l’application) ; domaine nu → 301 vers `www`.
- **Flux** : `syndication.ts` fournit `rssFeed()`, `atomFeed()` et `feedLinks()` pour toute liste de pages datées.

## Garde-fous

### `pnpm check:seo` (CI, après le build)

Démarre la version construite (`apps/web/.output`) sur deux hôtes locaux comme en production, lit le sitemap et échoue si :

- title absent, dupliqué ou hors 20-65 caractères ; description absente, dupliquée ou hors 70-165 ;
- pas exactement un `h1` ; canonical différent de l’URL ; `noindex` (meta ou en-tête) ;
- hreflang absent, non réciproque, ou `x-default` qui ne vise pas la page française ;
- lien interne cassé (4xx/5xx) ou vers une redirection ; image sans `alt` ; image de partage qui n’est pas une image ;
- JSON-LD illisible, sans `@context`, sans les propriétés requises de son type, ou qui annonce une question de FAQ ou un élément de fil d’Ariane absent de la page ;
- page liée mais absente du sitemap ; page du sitemap en erreur ;
- formulaire ou bouton sur une page servie sans JavaScript (oubli de `interactive: true`) ;
- robots.txt sans sitemap ou fermé à tous ; slash final, majuscules et pages inconnues mal traités.

En local : `pnpm build && pnpm check:seo` (lit `apps/web/.env` ; il faut une base migrée). Contre un serveur déjà lancé : `pnpm check:seo --base http://localhost:3101` (avec `PUBLIC_SITE_URL` réglé sur cette adresse). Les règles sont dans `scripts/check-seo-lib.mjs`, testées par `pnpm test:scripts`.

### Hook Claude Code (`.claude/settings.json`)

Après chaque Edit/Write d’un fichier de `apps/web/src/marketing/`, `.claude/hooks/seo-content-check.mjs` relit les sources (sans build, quelques dizaines de millisecondes) : longueurs des title/description écrits en clair dans les appels à `marketingHead`, doublons, slugs FR/EN en paires et adresses de `paths.ts` (FR sans `/en`, EN sous `/en`, uniques). Il ne signale que les erreurs qui touchent le fichier modifié et ne bloque jamais pour autre chose (fichier hors du site, erreur interne : sortie 0).

### Mesure Lighthouse

`scripts/seo/lighthouse-run.mjs` lance Lighthouse (mobile et desktop) sur les pages publiques ; `scripts/seo/compress-proxy.mjs` met une compression gzip devant le serveur local, comme Caddy en production. Lighthouse n’est pas une dépendance du dépôt : `LIGHTHOUSE_BIN=/chemin/vers/lighthouse node scripts/seo/lighthouse-run.mjs --base http://localhost:3102`.

## Pour l’opérateur

- `BRAND_SAME_AS` : profils officiels (LinkedIn, X…), URL https séparées par des virgules ; rien n’est affiché tant qu’elle est vide.
- Hôte canonique : `www` (`BRAND.siteUrl`, `PUBLIC_SITE_URL`). Le Caddyfile redirige le domaine nu en 301 et compresse les pages ; Nitro sert des copies Brotli/gzip de `/assets/*` (cache d’un an, `immutable`). Les pages de contenu ont `Cache-Control: public, max-age=300, stale-while-revalidate=86400`.
- Analytique : PostHog, Clarity et Crisp démarrent depuis l’application React. Tant que l’un d’eux est configuré (`VITE_POSTHOG_KEY`, `VITE_CLARITY_PROJECT_ID`, Crisp en mode cloud), toutes les pages gardent leur JavaScript (le site est alors plus lent sur mobile). Plausible, chargé par une balise, fonctionne dans tous les cas. Les balises publicitaires (`ad-tags.ts`) ne tournent pas sur les pages de contenu.
- Mettre à jour la date d’une page dans `PAGE_UPDATED` (`feeds.ts`) quand son contenu change ; les articles ont leur propre `updated`.

## Texte marketing

- FR : « Un site pensé pour être lu par Google et par les IA : chaque page s’affiche sans attendre, avec ses données structurées et son image de partage. »
- EN: “A site built to be read by Google and by AI: every page shows at once, with its structured data and its share image.”

## Limites honnêtes

- Les pages interactives (tarifs, accompagnement, audit, test IA, méthodologie, ressources, étude de cas) chargent encore le JavaScript de toute l’application (arbre de routes, i18n, zod, schéma) : leur score mobile reste sous 95. Le correctif durable est structurel (point d’entrée client séparé pour le site, ou découpage des loaders et `validateSearch` de l’application).
- Les mesures Lighthouse locales ont été faites sur une machine partagée avec d’autres processus : le TBT varie fortement d’un passage à l’autre.
- `PAGE_UPDATED` est tenu à la main (pas de date git en production).
- Les images de partage acceptent le titre et la description dans l’URL (comme `/api/og`) : n’importe qui peut dessiner une carte avec un texte de son choix sur le domaine.
