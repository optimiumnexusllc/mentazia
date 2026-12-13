# Robots IA et trafic venu des IA, en continu

## 1. Ce que ça fait pour le client

La page « Trafic IA » d’une marque a désormais trois onglets :

- **En continu** : chaque jour, combien de fois les robots des IA lisent le site (ChatGPT, Claude, Perplexity, Google, Bing, Meta, Common Crawl…), classés en trois rôles : *réponse en direct* (une IA lit la page pour répondre à quelqu’un maintenant : ChatGPT-User, Claude-User, Perplexity-User…), *indexation recherche IA* (OAI-SearchBot, Claude-SearchBot, PerplexityBot, Googlebot, Bingbot…) et *entraînement* (GPTBot, ClaudeBot, CCBot…). On y voit les pages les plus lues, les pages qui renvoient une erreur aux robots, les visites de personnes arrivées depuis une IA (par assistant, avec leurs pages d’arrivée), les conversions de ces visiteurs (nombre et valeur, par assistant) et, si GA4 est relié, les sessions et événements clés que Google Analytics attribue aux IA. Périodes : 7, 28 ou 90 jours.
- **Installation** : la clé de collecte et quatre façons d’alimenter l’onglet :
  1. l’extension WordPress Mentazia GEO 1.2.0 (case à cocher + clé) ;
  2. un petit script (`/t.js`, moins de 3 Ko, sans cookie) pour les sites non-WordPress, avec `mentazia("conversion", { name, value, currency, id })` sur la page de confirmation ;
  3. l’envoi de journaux bruts (Nginx/Apache « combined », Caddy, Cloudflare Logpush) par `curl` ou cron ;
  4. Google Analytics 4 (facultatif).
- **Analyse de journaux** : l’analyse ponctuelle existante, dans le navigateur.

Les robots sont **vérifiés** quand leur éditeur publie ses adresses IP : un robot qui se dit GPTBot mais vient d’ailleurs est compté à part comme « imitation » et exclu des totaux.

## 2. Pour l’opérateur

- Migration : `packages/lib/src/db/migrations/0042_ai_bots.sql` (6 tables, toutes en RLS, cascade sur `brands`) :
  `ai_collect_settings` (empreinte SHA-256 de la clé, indice masqué, identifiant public du script, propriété GA4), `ai_traffic_events` (événements bruts, 30 jours), `ai_crawler_daily`, `ai_referral_daily`, `ai_conversion_daily`, `ai_ga4_daily` (agrégats quotidiens).
- Aucune nouvelle variable d’environnement. GA4 réutilise `GOOGLE_SERVICE_ACCOUNT_JSON` (le compte de service de Search Console). Dans Google Cloud, activer l’API « Google Analytics Data API » sur le projet du compte de service.
- Worker : nouvelle file `ai-bots-nightly` (03:41 UTC) : purge des événements bruts de plus de 30 jours, puis synchronisation GA4 des marques reliées. Désactivée en mode démo, comme la synchronisation des moteurs de recherche.
- Points d’entrée publics (sans session) :
  - `POST /api/collect/v1/events` : `{ "events": [...] }`, 500 événements et 512 Ko au plus, clé en `Authorization: Bearer mzk_…` (ou `X-Mentazia-Key`). Depuis un navigateur : `{ "site": "mzs_…", "events": [...] }`, visites et conversions uniquement, origine limitée au domaine de la marque. Réponse `202 { accepted, duplicates, rejected }`.
  - `POST /api/collect/v1/logs` : journal texte (ou `Content-Encoding: gzip`), 8 Mo décompressés au plus, clé obligatoire.
  - `GET /t.js` : le script.
  - CORS ouvert (`*`, sans cookie). Limites en mémoire : 120 requêtes en rafale par adresse (2/s ensuite), 20 clés erronées par adresse, 50 000 événements en rafale par marque (5/s ensuite). Elles se remettent à zéro au redémarrage et ne sont pas partagées entre instances.
- Idempotence : chaque événement porte une clé (son `id`, sinon une empreinte de son contenu ; pour les journaux, l’empreinte de la ligne et de son rang). Renvoyer un lot ou un fichier ne compte rien deux fois tant que les événements bruts sont conservés : c’est pourquoi seuls les événements des 30 derniers jours sont acceptés.
- Vérification des robots : plages officielles téléchargées et gardées 24 h en mémoire :
  OpenAI (`openai.com/gptbot.json`, `searchbot.json`, `chatgpt-user.json`), Anthropic (`claude.com/crawling/bots.json`), Perplexity (`www.perplexity.ai/perplexitybot.json`, `perplexity-user.json`), Google (`developers.google.com/static/crawling/ipranges/common-crawlers.json`), Bing (`www.bing.com/toolbox/bingbot.json`), Common Crawl (`index.commoncrawl.org/ccbot.json`). Sans liste publiée (Meta, ByteDance, Amazon, Mistral, DuckDuckGo) ou si la liste est injoignable : « non vérifié ». Le serveur doit pouvoir joindre ces adresses en sortie.
- **RGPD / vie privée** :
  - aucune adresse IP n’est stockée : celle d’un robot sert à la vérification puis est jetée ; celle d’un visiteur humain n’est ni envoyée par l’extension ni par le script ;
  - pas de cookie ; le script garde un identifiant de visite aléatoire dans `sessionStorage` (effacé à la fermeture de l’onglet), uniquement pour les visiteurs venus d’une IA, et ne fait rien en cas de Do Not Track ou Global Privacy Control ;
  - seuls le chemin de la page (sans paramètres, sauf `utm_source`) et l’origine du référent sont transmis ; l’identifiant de visite est haché avec l’identifiant de la marque côté serveur ;
  - événements bruts effacés après 30 jours, agrégats anonymes conservés.
  Base légale suggérée pour les clients : intérêt légitime / mesure d’audience exemptée (lignes directrices CNIL), à mentionner dans leur politique de confidentialité ; à faire valider par le conseil juridique avant d’en faire un argument commercial.
- Extension WordPress 1.2.0 : nouvelle classe `includes/class-ai-traffic.php`, options `mentazia_geo_ai_queue` et `mentazia_geo_ai_last`, tâche cron `mentazia_geo_ai_send` (toutes les 5 minutes, plus un envoi anticipé dès 500 événements en attente). File limitée à 2 000 événements. Le zip publié exclut désormais le dossier `tests/`. Tests : `php integrations/wordpress/mentazia-geo/tests/run.php`.

## 3. Texte marketing

**FR** — *Voyez les IA lire votre site, et ce qu’elles vous rapportent.* Mentazia suit en continu les passages de ChatGPT, Claude, Perplexity, Google et Bing sur vos pages, repère les imitateurs grâce aux adresses officielles des robots, signale les pages en erreur pour eux, puis relie les visiteurs envoyés par les assistants IA à vos ventes et inscriptions. Extension WordPress, script de 3 Ko sans cookie ou simple envoi de journaux : installé en cinq minutes, sans donnée personnelle conservée.

**EN** — *See AI read your site, and what it brings you.* Mentazia continuously tracks ChatGPT, Claude, Perplexity, Google and Bing crawling your pages, catches impostors using the crawlers’ official IP ranges, flags pages that fail for them, then ties visitors sent by AI assistants to your sales and sign-ups. WordPress plugin, a 3 KB cookie-free script or a plain log upload: set up in five minutes, with no personal data kept.

## 4. Limites honnêtes

- Le script JavaScript ne voit pas les robots (ils n’exécutent pas le JavaScript) : il faut l’extension WordPress ou l’envoi de journaux pour eux.
- Beaucoup d’assistants n’envoient pas de référent (applis mobiles, copier-coller de lien) : ces visites tombent en « direct » et ne sont pas attribuées. Les chiffres sont un minimum.
- L’attribution d’une conversion ne dure que la session de navigation (pas de cookie) : un visiteur qui revient acheter le lendemain n’est pas attribué.
- Derrière un proxy autre que Cloudflare, l’extension prend la dernière adresse de `X-Forwarded-For` ; une configuration atypique peut faire passer de vrais robots en « imitations » (filtre `mentazia_geo_client_ip` pour corriger).
- Google-Extended et Applebot-Extended sont des jetons robots.txt, pas des robots qui visitent : ils n’apparaîtront jamais. Anthropic publie une seule liste pour tous ses robots.
- L’identifiant public du script peut être copié par un tiers pour envoyer de fausses visites depuis un serveur (l’origine n’est contrôlée que pour les navigateurs). Régénérer la clé change aussi cet identifiant.
- GA4 : 28 derniers jours, « événements clés » tels que configurés dans la propriété, revenu dans la devise de la propriété. Les sources sont reconnues par leur nom (`chatgpt.com`, `perplexity`…).
- Les limites de débit sont en mémoire, par instance.
- Envoi de journaux : 8 Mo décompressés par requête ; au-delà, découper le fichier.
