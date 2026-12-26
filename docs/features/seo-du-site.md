# SEO technique du site public

## Ce que cela apporte

Le site mentazia.com (français sans préfixe, anglais sous `/en`) est lisible tel quel par Google, Bing et les moteurs IA, et rapide sur mobile :

- **Pages sans le moteur de l’application.** Toutes les pages du site (accueil, tarifs, accompagnement, audit, test IA, méthodologie, ressources, contenus…) sont rendues côté serveur puis envoyées sans React. Un seul petit script du site (`marketing/site-script.js`, environ 3 Ko, inclus dans la page) ajoute ce que le HTML ne fait pas seul : Échap ferme le menu mobile, mémorisation de la langue et de la devise, choix de la devise, filtre des ressources, calculatrice de la méthodologie, boutons « Copier » de l’audit, état « en cours » des formulaires. Sans JavaScript, chaque page reste complète.
- **Formulaires sans JavaScript.** L’audit, le test IA et la demande de devis sont de vrais formulaires `method="post"` (URL-encodés) envoyés à leur propre page. Un résultat est gardé 30 minutes sous un jeton aléatoire et le serveur renvoie vers la page avec ce jeton (`?r=…`, motif post/redirect/get) : un rechargement ne renvoie pas le formulaire. Un formulaire refusé (champ invalide, limite atteinte, vérification anti-robot) est dessiné directement dans la réponse à l’envoi, avec ce que le visiteur a saisi et un statut 422, 429 ou 503 : rien n’est gardé pour lui. Une page qui montre un résultat (ou un lien `?r=` expiré, qui le dit en clair) est toujours `private, no-store` et `X-Robots-Tag: noindex`, posés par la route elle-même.
- **Garde-fous des formulaires** (`server/public-tools.ts`) : corps refusé au-delà de 64 Ko (413) avant toute lecture, multipart refusé (415), corps illisible → 400 ; Caddy refuse aussi tout corps de plus de 1 Mo sur `www`. Envoi depuis un autre site refusé (403) : l’en-tête `Origin` doit être exactement le schéma et l’hôte du site (`X-Forwarded-Proto` de Caddy compris) ; sans `Origin`, `Sec-Fetch-Site` `cross-site`/`same-site` ou un `Referer` étranger suffisent à refuser. Seuls les messages écrits pour le visiteur (`VisitorError`) lui sont montrés ; toute autre erreur (base de données, réseau…) est journalisée et remplacée par une phrase générique. Après un succès, aucune donnée personnelle n’est gardée avec le résultat (ni e-mail, ni nom, ni téléphone). Au plus 10 résultats gardés par adresse et 128 Ko par résultat (au-delà, il est affiché directement).
- **Limites de débit partagées** (table `public_tool_counters`, `server/public-limits.ts`) : comptées en base, donc communes à toutes les instances et conservées au redémarrage. Audit : 5 par heure par adresse IP (IPv6 regroupée par /64) et par e-mail (sans `+étiquette`, sans points pour Gmail), plafond global `PUBLIC_AUDIT_HOURLY_LIMIT`/`PUBLIC_AUDIT_DAILY_LIMIT`, 5 audits simultanés au plus par serveur et 45 secondes au plus par audit. Test IA : 5 par heure par adresse et par e-mail, `AI_CHECK_DAILY_LIMIT` par jour ; le plafond global est vérifié avant de compter la demande du visiteur. Devis : 5 par jour par adresse et par e-mail ; les e-mails de confirmation aux adresses saisies sont plafonnés par jour (`QUOTE_CONFIRMATION_DAILY_LIMIT`). Une demande de devis enregistrée compte comme envoyée même si les e-mails échouent.
- **Turnstile (facultatif).** Si `TURNSTILE_SECRET_KEY` et `VITE_TURNSTILE_SITE_KEY` sont renseignées, les trois formulaires affichent le widget Cloudflare (script de Cloudflare, sans React) et le serveur vérifie le jeton (`siteverify`, nom d’hôte du site ou de l’application) avant tout traitement. Sans les clés, rien ne change.
- **Devise.** Les prix sont écrits dans les quatre devises, une seule affichée : la page est la même pour tous (elle ne lit ni cookie ni pays), avec la devise par défaut de la langue (euro en français, dollar en anglais) ; le script choisit ensuite le choix mémorisé du visiteur, sinon son fuseau horaire, sinon la région de sa langue (`fr-CI`).
- Une page qui a vraiment besoin de React le déclare avec `interactive: true` dans son head (aujourd’hui : l’étude de cas avec graphique).
- **Métadonnées complètes** : title et description uniques, canonical, hreflang `fr`/`en`/`x-default` réciproques, Open Graph et Twitter, et une **image de partage dessinée pour chaque page** (`/og/<chemin>.png?v=<version>`, avec `@workspace/og`). L’adresse ne porte que la page : le titre et la description sont lus dans la page rendue par le serveur, seules les pages réelles du site ont une image (404 sinon), chaque image est dessinée au plus une fois par jour et servie avec `max-age=86400` ; changer `OG_CARD_VERSION` (`seo.ts`) renouvelle les images après une refonte.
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
- formulaire ou bouton qui ne marche pas sans React sur une page servie sans JavaScript : seuls passent les formulaires `method="post"`/`"get"` et les contrôles du script du site (`data-currency-pick`, `data-filter-pick`, `data-copy-target`, `data-calc-input`). Un gestionnaire React (`onClick`, `useEffect`) ne laisse aucune trace dans le HTML : une page qui en dépend doit déclarer `interactive: true` ;
- page statique dont le HTML change selon le visiteur (même page relue avec un cookie de devise, `CF-IPCountry` et `Accept-Language` différents) ;
- robots.txt sans sitemap ou fermé à tous ; slash final, majuscules et pages inconnues mal traités.

En local : `pnpm build && DATABASE_URL=postgres://…/elmo_<nom>_test pnpm check:seo` (lit sinon `apps/web/.env` ; il faut une base migrée). La vérification lance l’application : elle refuse une base dont le nom ne finit pas par `_test`, sauf avec `--any-database`. Contre un serveur déjà lancé : `pnpm check:seo --base http://localhost:3101` (avec `PUBLIC_SITE_URL` réglé sur cette adresse). Les règles sont dans `scripts/check-seo-lib.mjs`, testées par `pnpm test:scripts`.

### Hook Claude Code (`.claude/settings.json`)

Après chaque Edit/Write d’un fichier de `apps/web/src/marketing/`, `.claude/hooks/seo-content-check.mjs` relit les sources (sans build, quelques dizaines de millisecondes) : longueurs des title/description écrits en clair dans les appels à `marketingHead`, doublons, slugs FR/EN en paires et adresses de `paths.ts` (FR sans `/en`, EN sous `/en`, uniques). Il ne signale que les erreurs qui touchent le fichier modifié (20 au plus, texte cité sur une ligne de 80 caractères au plus) et ne bloque jamais pour autre chose (fichier hors du site, erreur interne : sortie 0).

### Mesure Lighthouse

`scripts/seo/lighthouse-run.mjs` lance Lighthouse (mobile et desktop) sur les pages publiques ; `scripts/seo/compress-proxy.mjs` met une compression gzip devant le serveur local, comme Caddy en production. Lighthouse n’est pas une dépendance du dépôt : `LIGHTHOUSE_BIN=/chemin/vers/lighthouse node scripts/seo/lighthouse-run.mjs --base http://localhost:3102`. Le proxy envoie au serveur son propre hôte (`localhost:3101`) : lancez le serveur avec `PUBLIC_SITE_URL=http://localhost:3101`, sinon l’accueil mesuré est celui de l’application. Rapports dans `docs/features/seo-mesures/` (`lighthouse-pages-interactives.json` : avant/après le passage des pages interactives sans React).

## Pour l’opérateur

- `BRAND_SAME_AS` : profils officiels (LinkedIn, X…), URL https séparées par des virgules ; rien n’est affiché tant qu’elle est vide.
- Hôte canonique : `www` (`BRAND.siteUrl`, `PUBLIC_SITE_URL`). Le Caddyfile redirige le domaine nu en 301 et compresse les pages ; Nitro sert des copies Brotli/gzip de `/assets/*` (cache d’un an, `immutable`). Les pages du site ont `Cache-Control: public, max-age=300, stale-while-revalidate=600` (court, pour qu’après un déploiement aucune page gardée ne vise une feuille de style disparue) ; une page qui pose un cookie ou montre le résultat d’un visiteur est en `private, no-store`. Seules les pages connues du site (celles du sitemap et les études de cas) sont réécrites : l’application et les pages inconnues gardent leur rendu en continu (streaming).
- Sécurité des pages sans React : leur `Content-Security-Policy` n’autorise aucun script en ligne sauf le script du site, par son empreinte `sha256` calculée au démarrage (`staticPagePolicy`) ; les pages qui gardent React conservent `'unsafe-inline'`. Les images de partage d’une page absente (étude de cas pas encore publiée) ne sont gardées en échec qu’une minute.
- Markdown des pages : `/<page>.md` est en cache public une heure ; demandé par `Accept: text/markdown` à l’adresse de la page, il est en `private` avec `Content-Location` vers le `.md` (un cache partagé qui ignorerait `Vary` ne le servira pas à un navigateur). Chaque page est rendue au plus une fois toutes les cinq minutes ; les études de cas ne sont jamais gardées (`no-store`), pour qu’un retrait de consentement soit immédiat. Une adresse `.md` sans page répond 404 directement.
- La maintenance limitée à l’application laisse en ligne tout le site : pages, Markdown, images de partage, `llms.txt`, `llms-full.txt`, `sitemap.xml`, `brand-facts.json`.
- Analytique : PostHog, Clarity et la bannière de consentement démarrent depuis l’application React. Sur les déploiements Mentazia (cloud, démo), aucun traceur ni outil tiers ne se charge avant le consentement, quel que soit le pays du visiteur : la bannière s’ouvre partout tant qu’aucun choix n’est enregistré. Crisp ne se charge qu’au clic sur le bouton d’assistance de l’application (puis aux visites suivantes de ce navigateur, jusqu’à la déconnexion) et, en démo, après acceptation des statistiques. Tant que PostHog ou Clarity est configuré (`VITE_POSTHOG_KEY`, `VITE_CLARITY_PROJECT_ID`), ou en mode démo avec Crisp ou avec des identifiants publicitaires dans `ad-tags.ts`, toutes les pages gardent leur JavaScript (le site est alors plus lent sur mobile ; le script du site y tourne aussi). Plausible, chargé par une balise, fonctionne dans tous les cas.
- Mettre à jour la date d’une page dans `PAGE_UPDATED` (`feeds.ts`) quand son contenu change ; les articles ont leur propre `updated`.

## Texte marketing

- FR : « Un site pensé pour être lu par Google et par les IA : chaque page s’affiche sans attendre, avec ses données structurées et son image de partage. »
- EN: “A site built to be read by Google and by AI: every page shows at once, with its structured data and its share image.”

## Limites honnêtes

- La devise d’une page n’utilise plus le pays donné par Cloudflare (`CF-IPCountry`) : une page identique pour tous ne peut pas le lire. Le navigateur choisit d’après le choix mémorisé, le fuseau horaire puis la région de la langue ; un visiteur d’Abidjan dont le navigateur est réglé sur un autre fuseau et en `fr` sans région voit des euros jusqu’à ce qu’il change de devise.
- Les résultats des outils gratuits (audit, test IA, devis) sont gardés 30 minutes dans la mémoire du serveur : un redémarrage les efface (le visiteur voit « résultat expiré » et relance), et plusieurs instances derrière un répartiteur demanderaient un stockage partagé ou une affinité de session. Les limites de débit, elles, sont en base. Les images de partage et le Markdown sont en cache mémoire, par instance.
- Les limites de débit sont des fenêtres fixes (heure, jour UTC) : à la bascule d’une fenêtre, un visiteur peut obtenir jusqu’au double de sa limite sur une courte période. Le plafond de 5 audits simultanés est propre à chaque instance.
- Le jeton `?r=` n’est pas lié au navigateur (pas de cookie) : qui reçoit le lien voit le résultat pendant 30 minutes, mais ce résultat ne contient plus aucune donnée personnelle (l’e-mail et les coordonnées ne sont pas gardés).
- Avec Turnstile activé, un visiteur sans JavaScript ne peut plus envoyer les formulaires (un message le lui dit).
- Sans JavaScript, le choix de devise, le filtre des ressources, la calculatrice et les boutons « Copier » ne réagissent pas (la page montre la devise par défaut, tous les articles et le calcul de départ) ; les formulaires, eux, fonctionnent.
- L’étude de cas avec graphique charge encore l’application React.
- Les mesures Lighthouse locales ont été faites sur une machine partagée avec d’autres processus : le TBT varie fortement d’un passage à l’autre.
- `PAGE_UPDATED` est tenu à la main (pas de date git en production).
