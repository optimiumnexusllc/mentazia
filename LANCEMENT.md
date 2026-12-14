# Mentazia : guide de lancement

Mentazia mesure la visibilité d'une marque dans les réponses des IA (ChatGPT, Google AI Mode, AI Overviews, Gemini, Bing, Claude, Mistral, Perplexity…) et dit quoi faire pour être cité davantage.

L’interface est **bilingue français / anglais**. Cette base est un fork d'[Elmo](https://github.com/elmohq/elmo) (licence MIT), rebrandé, traduit en français et adapté. La licence MIT impose seulement de conserver le fichier `LICENSE.md` d'origine dans le code ; elle autorise l'usage commercial, la modification et la revente.

---

## 1. Ce qui a été fait

| Domaine | Changement |
|---|---|
| Marque | Nom **Mentazia**, logo octogone (8 côtés), couleur indigo `#4338ca` + accent or `#f5b301`. Tout est centralisé dans `packages/config/src/brand.ts`. |
| Langue | Interface entièrement en français (≈1 400 textes), dates et nombres au format français, e-mails transactionnels en français. |
| IA en français | L'analyse d'onboarding propose des prompts dans la langue du marché de la marque (français par défaut) ; le rapport d'opportunités est rédigé en français. |
| Nettoyage | Supprimé : clé PostHog d'Elmo (vos données partaient chez eux), identifiants Google Ads / Meta Pixel d'Elmo, chat Crisp d'Elmo, témoignage client, note G2, liens GitHub. Tout est désormais piloté par vos propres variables d'environnement. |
| Pages d'inscription | Nouvel argumentaire commercial en français, axé sur la **transparence des chiffres** (la première objection des acheteurs dans cette catégorie). |
| Corrections | Identifiants d'URL avec accents (« Société Générale » → `societe-generale`) ; la page d'une marque fraîchement créée n'affiche plus de 404. |
| Données | Configuration prête pour **cloro** (vraies interfaces ChatGPT/Google/Gemini/Bing) + **OpenRouter** (Claude, Mistral, DeepSeek, Qwen, Kimi, Perplexity, Grok + juge de mentions). |
| Déploiement | Script tout-en-un `deploy/mentazia.sh` : installation, HTTPS automatique, pare-feu, sauvegardes, mises à jour. |
| Fidélisation et agences | Bilan e-mail hebdomadaire avec alertes, rapport client PDF en marque blanche, badge « Score GEO » intégrable (section 13). |

Vérifications : lint, typage et shellcheck OK, plus de 2 000 tests unitaires au vert.

---

## 2. Avant de lancer : la checklist

1. **Nom de domaine.** Achetez `mentazia.com` (et idéalement `mentazia.ai`). Tout est déjà configuré pour ce domaine ; si vous en changez, modifiez **un seul fichier** : `packages/config/src/brand.ts`.
2. **Marque déposée.** Faites une recherche INPI / EUIPO / OAPI (Afrique francophone) sur « Mentazia » avant d'investir dans le marketing.
3. **Pages légales.** L'application pointe vers `https://www.mentazia.com/legal/terms`, `/privacy`, `/cookies`, `/subprocessors` et `/acceptable-use`. Rédigez-les (CGU, politique de confidentialité RGPD / loi ivoirienne 2013-450, cookies, sous-traitants : cloro, OpenRouter, Stripe, Resend…).
4. **Site vitrine.** Le dossier `apps/www` contient encore le site marketing d'Elmo : **ne le déployez pas tel quel**. Créez une landing page Mentazia (ou demandez-la-moi).

---

## 3. Les comptes à ouvrir

| Service | Rôle | Coût indicatif |
|---|---|---|
| [cloro](https://cloro.dev) | Lit les vraies réponses de ChatGPT, Google AI Mode, AI Overviews, Gemini, Bing | Abonnement à crédits, à partir de ~30 $/mois |
| [OpenRouter](https://openrouter.ai) | Claude, Mistral, DeepSeek, Perplexity… + juge de mentions + onboarding | À l'usage |
| [Stripe](https://stripe.com) | Abonnements | % par transaction |
| [pawaPay](https://pawapay.io) | Mobile money (Orange Money, Wave, MTN MoMo, Moov…) en Afrique, paiements d'avance | % par transaction, à négocier |
| [Resend](https://resend.com) | E-mails (vérification, mot de passe, factures) | Gratuit au départ |
| Google Cloud | Bouton « Continuer avec Google » | Gratuit |
| Cloudflare Turnstile | Anti-robots à l'inscription | Gratuit |
| PostgreSQL | Base de données (Neon, Supabase, ou dans Docker) | Gratuit → 20 $/mois |

> Avec cloro, compter environ 0,65 $ par prompt suivi et par mois sur les moteurs « réels » (estimation de la doc d'Elmo). Exemple : un client à 50 prompts coûte ~30 $/mois en données pour 99 $ facturés.

---

## 4. Démarrer en local

```bash
pnpm install
cp .env.mentazia.example .env      # ou une config locale, voir ci-dessous
cp .env apps/web/.env
pnpm --filter @workspace/lib exec drizzle-kit migrate
pnpm --filter @workspace/web dev       # http://localhost:3000
pnpm --filter @workspace/worker dev    # dans un 2e terminal
```

Pour tester sans aucune clé API, utilisez `DEPLOYMENT_MODE=local`, `SCRAPE_TARGETS=stub:stub`, `ONBOARDING_LLM_TARGET=stub:stub`, `TYPESAFE_API_KEY=stub` : l'application fonctionne avec des réponses factices.

---

## 5. Mettre en production : déploiement tout-en-un

Un seul script installe tout sur un VPS **Ubuntu 22.04/24.04 ou Debian 12** vierge (4 Go de RAM conseillés, 2 Go minimum : le script ajoute alors de la mémoire d'échange).

**Étape 1 : DNS.** Chez le registrar de mentazia.com, créez trois enregistrements A vers l'adresse IP du VPS : `@`, `www` et `app`.

**Étape 2 : envoyer le code sur le serveur** (depuis votre ordinateur) :
```bash
scp mentazia-plateforme.zip root@IP_DU_VPS:/opt/
ssh root@IP_DU_VPS
cd /opt && apt-get update && apt-get install -y unzip && unzip mentazia-plateforme.zip && cd mentazia
```

**Étape 3 : installer**
```bash
sudo ./deploy/mentazia.sh install
```
Le script installe Docker, le pare-feu (seuls SSH, 80 et 443 sont ouverts), fail2ban et la mémoire d'échange si besoin. Il vous demande ensuite vos clés (cloro, OpenRouter, Stripe, Resend, Google), génère les secrets, vérifie le DNS, construit et démarre l'application avec HTTPS automatique, puis programme une sauvegarde de la base chaque nuit. Les clés que vous n'avez pas encore peuvent rester vides.

**Étape 4 : finaliser**
```bash
# 1. Inscrivez-vous sur https://app.mentazia.com/auth/register, puis :
sudo ./deploy/mentazia.sh admin vous@mentazia.com
```
- **Stripe, en trois gestes** (détail : `docs/features/paiements.md`) :
  1. dans Stripe, créez une **clé restreinte** avec les permissions listées sur `/admin/billing` (Customers, Checkout Sessions, Customer portal, Subscriptions, Prices, Products, Webhook Endpoints en écriture ; Tax Settings en lecture, facultatif), mettez-la dans `STRIPE_SECRET_KEY` (`sudo ./deploy/mentazia.sh config`) ;
  2. ouvrez `https://app.mentazia.com/admin/billing` (menu Paiements) et cliquez **Créer le webhook** : l’adresse `https://app.mentazia.com/api/auth/stripe/webhook`, les événements et le secret de signature (conservé chiffré) sont réglés pour vous ; `STRIPE_WEBHOOK_SECRET` n’est plus nécessaire ;
  3. cliquez **Synchroniser** les prix : la page montre ce qui sera créé, puis le fait.
  En mode live, chaque action demande de taper `LIVE`, votre mot de passe et une connexion de moins de 10 minutes. Avant de passer en live, pendant que l’application tourne encore avec une clé de test, faites la vérification complète : `sudo ./deploy/mentazia.sh stripe-verify --wait`, puis dans un autre terminal `stripe trigger customer.subscription.updated` (Stripe CLI connectée au même compte). Passez ensuite à la clé live et refaites les étapes 2 et 3 (le webhook et les prix live sont distincts de ceux de test). `sudo ./deploy/mentazia.sh stripe-setup` reste disponible et fait la même synchronisation des prix en ligne de commande.
- **Google OAuth**, URI de redirection : `https://app.mentazia.com/api/auth/callback/google`.
- **Resend** : ajoutez le domaine `mail.mentazia.com` et ses enregistrements DNS (SPF, DKIM).

**Exploitation au quotidien**

| Commande | Effet |
|---|---|
| `sudo ./deploy/mentazia.sh status` | État des services, HTTPS, clés manquantes, dernière sauvegarde |
| `sudo ./deploy/mentazia.sh update` | Sauvegarde, puis reconstruit et redéploie la nouvelle version (migrations incluses) |
| `sudo ./deploy/mentazia.sh config` | Modifie le `.env` (ajout de clés), puis redémarre |
| `sudo ./deploy/mentazia.sh logs web` | Journaux en direct (`web`, `worker`, `caddy`, `postgres`) |
| `sudo ./deploy/mentazia.sh backup` | Sauvegarde immédiate (dossier `backups/`, 14 jours conservés) |
| `sudo ./deploy/mentazia.sh restore backups/xxx.dump` | Restauration (avec confirmation) |
| `sudo ./deploy/mentazia.sh check-dns` | Vérifie que le domaine pointe bien sur le serveur |
| `sudo ./deploy/mentazia.sh maintenance on "message"` | Met la plateforme en maintenance (`off` pour rouvrir, `status` pour l’état) |

> Pour une mise à jour : remplacez les fichiers (nouveau zip) ou faites `git pull` si le code est dans un dépôt git, puis lancez `update`. Copiez régulièrement le dossier `backups/` hors du serveur (par exemple avec rclone vers un stockage S3).

## 6. Tarifs et devises

Les offres sont définies dans `packages/config/src/plans.ts`, les prix par devise dans `packages/config/src/currency.ts` :

| Offre | USD | EUR | FCFA (XOF / XAF) | Marques | Prompts |
|---|---|---|---|---|---|
| Starter | 29 $ | 29 € | 15 000 | 1 | 50 (ChatGPT) |
| Basic | 99 $ | 99 € | 49 000 | 1 | 50, 4 moteurs |
| Pro | 299 $ | 299 € | 149 000 | 2 | 150 + 20 premium |
| Business | 649 $ | 649 € | 325 000 | 5 | 350 + 30 premium |

L’annuel vaut 10 mois. Les prix FCFA sont fixés pour le marché local (pas une conversion).

**Devise adaptée à chaque client, automatiquement :**
- le site et l’application choisissent la devise selon le pays du visiteur (en-tête Cloudflare `cf-ipcountry` si présent, sinon la langue du navigateur, puis son fuseau horaire) : zone UEMOA → FCFA BCEAO (XOF), zone CEMAC → FCFA BEAC (XAF), zone euro + Maroc, Tunisie, Algérie → EUR, ailleurs → USD ;
- le visiteur peut changer de devise sur la page Tarifs ; son choix est mémorisé (cookie `mentazia_currency`) et repris au paiement Stripe ;
- chaque prix Stripe porte ses montants EUR, XOF et XAF (`currency_options`).

> **Important** : après un changement de prix dans le code, ouvrez `/admin/billing` et cliquez **Synchroniser** (ou `sudo ./deploy/mentazia.sh stripe-setup`). Une devise manquante est ajoutée au prix existant ; un montant changé crée un nouveau prix pour les nouveaux clients, et la page indique combien d’abonnés restent sur l’ancien. Dans Stripe, activez ensuite les moyens de paiement utiles à l’Afrique (cartes, et Wave / Orange Money via un partenaire si besoin).

---

## 7. Où modifier quoi

| Je veux changer… | Fichier |
|---|---|
| Nom, domaine, e-mail de contact, couleurs | `packages/config/src/brand.ts` |
| Logo | `apps/web/public/icons/mentazia-icon*.svg/png` |
| Couleurs de l'interface | `apps/web/src/styles.css` (variables `--primary`, `--accent`) |
| Argumentaire des pages de connexion | `apps/web/src/components/auth/sales-panel.tsx` |
| Textes des e-mails | `packages/deployment/src/email-templates.ts` |
| Moteurs IA suivis | variable `SCRAPE_TARGETS` dans `.env` |
| Offres et prix | `packages/config/src/plans.ts` |

---

## 8. Bilingue FR / EN

- La langue est choisie automatiquement selon le navigateur (français par défaut), puis mémorisée quand l’utilisateur clique sur **FR · EN** (pages de connexion, audit) ou change de langue dans son menu utilisateur.
- E-mails, titres de pages, messages d’erreur et contenus générés par l’IA (prompts suggérés, rapport d’opportunités) suivent la langue de l’utilisateur.
- Le code source est écrit en français ; la traduction anglaise se fait à l’affichage grâce au paquet `packages/i18n`.
- **Ajouter ou corriger une traduction anglaise** : `packages/i18n/src/en-extra.ts` (texte français → texte anglais). Pour un nouveau texte avec des variables, écrivez directement `tl("Bonjour ${nom}", "Hello ${nom}")`.
- En développement, redémarrez le serveur après avoir modifié le dictionnaire.

## 9. Audit GEO (votre arme d’acquisition)

- **Page publique `/audit`** (sans compte) : le visiteur saisit son site et son e-mail, obtient un score sur 100 et une liste d’actions, puis est invité à créer un compte. Partagez ce lien partout : LinkedIn, groupes WhatsApp de dirigeants, prospection d’agences.
- **Chaque audit devient un lead** : liste dans **Admin → Leads**, avec export CSV. Un score faible est un prétexte idéal pour proposer un appel ou une prestation.
- **Corrections prêtes à copier** : pour chaque point en échec, l’audit génère le fichier à publier (règles robots.txt, llms.txt, données structurées Organization). Mentazia ne se contente pas de diagnostiquer, il corrige.
- **Dans l’application** : menu **Audit technique** pour chaque marque.
- Ce qui est vérifié : accès de 14 robots IA (OpenAI, Anthropic, Perplexity, Google, Microsoft, Apple, Meta, Common Crawl), contenu lisible sans JavaScript, sitemap, robots.txt, llms.txt, données structurées schema.org, titre/description/langue, noindex, Open Graph.
- Sécurité : les adresses internes ou privées sont refusées (protection SSRF), avec 5 audits gratuits par heure, par IP et par e-mail. Aucun coût d’API : l’audit ne consomme ni cloro ni OpenRouter.

## 10. Entité et domaine

- Entité légale affichée (pied de page, e-mails) : **Optimium Nexus, LLC** — modifiable dans `packages/config/src/brand.ts` (`legalEntity`).
- Domaine : **mentazia.com** (libre lors de la vérification du 29 novembre 2026). Adresses utilisées :
  - site vitrine et pages légales : `https://www.mentazia.com`
  - application : `https://app.mentazia.com`
  - démo : `https://demo.mentazia.com`
  - e-mails : `contact@mentazia.com` (contact), `notifications@mail.mentazia.com` (envoi via Resend)
- Nom : **Mentazia** = « mention » + « IA » ; numérologie M4 + E5 + N5 + T2 + A1 + Z8 + I9 + A1 = 35 → **8**.
- Avec votre LLC (Stripe Atlas), Stripe fonctionne directement en USD : les offres actuelles sont prêtes.

## 11. Pages légales

- Les conditions d'utilisation, la politique de confidentialité, les cookies, les sous-traitants et l'usage acceptable sont servis par l'application : `https://app.mentazia.com/legal/...`, en français et en anglais.
- Le contenu est dans `apps/web/src/lib/legal-content.ts`. Ce sont des **modèles à faire relire par un juriste** avant le lancement, notamment pour la TVA européenne, la vente aux consommateurs et votre hébergeur exact.

## 12. Site vitrine et référencement de Mentazia (SEO + GEO)

Le site vitrine est intégré à l'application : **un seul conteneur** sert `www.mentazia.com` (site public) et `app.mentazia.com` (application). Le domaine nu `mentazia.com` redirige vers `www`. Il suffit de `PUBLIC_SITE_URL=https://www.mentazia.com` dans `.env` (ajouté automatiquement par `install` et `update`).

**Pages (chacune en français et en anglais, avec sa propre adresse)**

| Page | Français | Anglais |
|---|---|---|
| Accueil | `/` | `/en` |
| Fonctionnalités | `/fonctionnalites` | `/en/features` |
| Tarifs (lus dans le catalogue des offres) | `/tarifs` | `/en/pricing` |
| Guide complet du GEO | `/geo` | `/en/geo` |
| 10 pages secteur | `/secteurs/banques`… | `/en/industries/banks`… |
| 8 pages ville | `/villes/abidjan`… | `/en/locations/abidjan`… |
| Glossaire (14 définitions) | `/glossaire`, `/glossaire/geo`… | `/en/glossary`, `/en/glossary/geo`… |
| À propos | `/a-propos` | `/en/about` |
| Test IA gratuit | `/test-ia` | `/en/ai-check` |
| Audit GEO gratuit | `/audit` | `/en/audit` |

Les contenus se modifient dans `apps/web/src/marketing/` (`content.ts` pour secteurs, villes, glossaire, fonctionnalités et FAQ ; `guide.ts` pour le guide). Le sitemap, `llms.txt` et les données structurées suivent automatiquement.

**Référencement technique (automatique)**

- Une adresse canonique par page et par langue, balises `hreflang` fr / en / x-default, Open Graph et Twitter.
- Données structurées schema.org : Organization, WebSite, SoftwareApplication (avec les offres et leurs prix), FAQPage, Article, Service, BreadcrumbList, DefinedTerm et DefinedTermSet.
- `robots.txt` : sur `www`, tous les robots sont autorisés, et les 14 robots IA sont nommés explicitement. Sur `app`, seules les pages légales et les badges sont ouverts aux robots.
- `sitemap.xml` : 84 adresses avec leurs paires de langue. `llms.txt` (format llmstxt.org) et `llms-full.txt`, le texte complet du site en anglais et en français pour les IA.
- Les pages de l'application appelées depuis `www` (connexion, tableau de bord) redirigent vers `app`, et les pages publiques appelées depuis `app` redirigent vers `www` : chaque page n'a qu'une adresse.

**À faire de votre côté**

- Ajouter `www.mentazia.com` dans **Google Search Console** et **Bing Webmaster Tools**, puis soumettre `https://www.mentazia.com/sitemap.xml`.
- Publier une étude par mois et ajouter de nouvelles villes et de nouveaux secteurs dans `content.ts` au fil de votre développement commercial.

## 13. Fonctionnalités pour fidéliser et vendre aux agences

### Bilan hebdomadaire (rétention)
Chaque lundi à 06:40 UTC, chaque utilisateur reçoit **un seul e-mail** qui couvre toutes ses marques : visibilité sur 7 jours et évolution, détail par moteur IA, concurrent le plus cité, meilleure opportunité. Une **alerte** passe en objet dès qu’un chiffre bouge fortement (visibilité ±5 pts, un moteur −10 pts, un concurrent qui passe devant, sentiment négatif +10 pts).
- Activé automatiquement dès que `RESEND_API_KEY` et `RESEND_FROM_EMAIL` sont renseignés (`WEEKLY_DIGEST=off` pour le couper).
- Langue : celle que la personne utilise dans l’application.
- Désinscription en un clic (norme Gmail/Yahoo `List-Unsubscribe`) + page de confirmation ; réglage dans **Paramètres de l’organisation → Notifications**, avec un bouton « M’envoyer un aperçu maintenant ».
- Jamais deux envois la même semaine, même si le job est relancé.

### Rapport client PDF en marque blanche (vente aux agences)
**Marque → Rapport client** : PDF de 4 pages (score GEO, visibilité par moteur, part de voix, sources citées, opportunités, points forts, plan d’action priorisé, audit technique), sur 7, 30 ou 90 jours, en français ou en anglais.
- **Paramètres de l’organisation → Marque blanche** : nom, logo, couleur, site, e-mail, mention de pied de page, option pour masquer « Propulsé par Mentazia ».
- Réservé aux offres **Pro et Business** (et sans restriction en auto-hébergé). Sur les autres offres, le rapport sort aux couleurs de Mentazia : c’est un argument pour monter en gamme.

### Badge « Score GEO » (croissance virale)
**Marque → Paramètres → Badge GEO** : un badge SVG à coller sur le site du client (code HTML ou Markdown fourni, thème clair ou sombre). Il renvoie vers une page de vérification publique qui invite chaque visiteur à tester son propre site sur `/audit`.
- Désactivé par défaut ; le score (60 % visibilité IA sur 30 jours, 40 % audit technique) est recalculé au plus une fois par jour.
- « Générer un nouveau lien » invalide l’ancien code d’intégration.
- **QR code aux couleurs de Mentazia** (logo octogone au centre, indigo et or) pour les supports physiques : vitrine, flyer, carte de visite, emballage. Téléchargeable en SVG (impression professionnelle) ou en PNG 2048 px, seul ou sous forme d’**autocollant** prêt à imprimer (score, QR code, « Scannez pour vérifier ce score et testez gratuitement votre propre site »).
- Sécurité : le QR code encode uniquement l’adresse officielle (`APP_URL`, jamais l’en-tête de la requête, donc impossible à détourner), en HTTPS, sans donnée personnelle ; l’adresse est imprimée en clair sous le code ; un nouveau lien désactive tous les QR codes imprimés.
- Lisibilité vérifiée avec trois lecteurs (ZXing, utilisé par Android ; OpenCV ; ArUco), y compris réduit à 120 px et flouté : correction d’erreur maximale (niveau H) et taille de grille minimale.
- Chaque scan est compté (« Scans du QR code ») : la marque mesure l’efficacité de ses supports imprimés.

### Test IA gratuit en direct (acquisition)
`app.mentazia.com/test-ia` (aussi accessible via `mentazia.com/test-ia`) : le visiteur saisit sa marque, son site et ce que cherchent ses clients (« banque en ligne à Abidjan »). Mentazia pose réellement la question à 3 assistants IA configurés (ChatGPT, Perplexity, Gemini en priorité) et affiche, pour chacun : cité ou absent, son rang dans la liste, l’extrait de réponse et **les concurrents recommandés à sa place**. C’est la démonstration la plus parlante du problème que vous résolvez.
- Chaque test est enregistré comme prospect (Admin → Leads, source « Test IA »).
- Coûts maîtrisés : 5 tests par heure par visiteur et par e-mail, plafond global `AI_CHECK_DAILY_LIMIT` (200 par défaut, 0 pour désactiver).
- Utilisez-le en rendez-vous commercial : lancez le test devant le prospect, sur sa marque, en direct.

### Trafic IA (prouver le retour sur investissement)
**Marque → Trafic IA** : déposez les journaux d’accès du site (Nginx, Apache, Caddy, Cloudflare, compressés en `.gz` ou non). Mentazia affiche :
- les **visiteurs envoyés par les IA** (ChatGPT, Perplexity, Gemini, Copilot, Claude, Mistral…), par source et par page d’arrivée, y compris via le marqueur `utm_source=chatgpt.com` ;
- les **robots IA** qui lisent le site (GPTBot, ChatGPT-User, OAI-SearchBot, ClaudeBot, PerplexityBot, Googlebot, Bingbot…), séparés entre robots de réponse et robots d’entraînement ;
- les **pages en erreur pour les IA** (404, 500…), à corriger en priorité, et les pages qu’elles lisent le plus ;
- l’évolution jour par jour.

L’analyse se fait **dans le navigateur** : les journaux, qui contiennent les adresses IP des visiteurs, ne sont jamais envoyés au serveur (argument RGPD). Le Caddyfile active désormais le journal d’accès de votre propre serveur : `docker compose logs --no-log-prefix caddy > access.log`.

C’est la réponse à la question que pose tout client au bout de trois mois : « combien de clients l’IA m’a-t-elle apportés ? ».

### Packs sectoriels (démarrage en un clic)
**Marque → Paramètres → Prompts → Choisir un pack** : 10 secteurs prêts à l’emploi (banques, assurances, santé, immobilier, hôtels et tourisme, e-commerce, éducation, cabinets, agences, logiciels), 10 questions chacun, en français ou en anglais, adaptées à la ville du client (« Quelle est la meilleure banque à Abidjan ? »). Les questions déjà suivies sont repérées, celles à personnaliser (`[produit]`) sont décochées par défaut. Les mêmes questions apparaissent sur les pages secteurs du site vitrine : le prospect voit exactement ce qui sera mesuré.

### Extension WordPress « Mentazia GEO » (agir, pas seulement mesurer)
Environ 40 % des sites tournent sous WordPress. L’extension applique les corrections de l’audit sans toucher au code :
- **robots.txt** : autorise explicitement les robots de réponse des IA (et, au choix, ceux d’entraînement) en laissant `wp-admin` fermé ;
- **/llms.txt** : résumé du site (nom, slogan, pages, derniers articles), mis à jour à chaque publication ;
- **données structurées Organization** sur la page d’accueil (désactivées automatiquement si Yoast, Rank Math, AIOSEO, SEOPress ou The SEO Framework les publient déjà) ;
- **mode connecté** (facultatif) : avec une clé API Mentazia (permission lecture) et l’ID de la marque, elle affiche le score dans WordPress et applique chaque jour les règles robots.txt du dernier audit.

Rien n’est publié si le site demande à ne pas être indexé. La clé API n’est jamais réaffichée et est supprimée à la désinstallation. Interface en français ou en anglais selon la langue de WordPress.

Où la trouver : **Marque → Audit technique**, carte « Appliquer automatiquement avec WordPress » (téléchargement, étapes, ID à copier). Le fichier `mentazia-geo.zip` est reconstruit à chaque build depuis `integrations/wordpress/mentazia-geo`. Tests : `php integrations/wordpress/tests/run.php`.

Pour le publier sur wordpress.org (visibilité gratuite, des millions d’utilisateurs) : créez un compte sur wordpress.org, soumettez le zip sur https://wordpress.org/plugins/developers/add/, puis, après validation (quelques jours à quelques semaines), poussez le contenu du dossier dans le dépôt SVN qu’on vous attribue. Le `readme.txt` est déjà au format attendu.

Les mêmes corrections sont accessibles par l’API (`GET /api/v1/brands/{id}/site-fixes`) pour les agences qui gèrent d’autres CMS.

### Console d’administration et mode maintenance
Les comptes administrateurs (`sudo ./deploy/mentazia.sh admin vous@mentazia.com`) ont accès à **/admin** : marques, utilisateurs (avec emprunt d’identité pour le support), tâches de fond, leads de l’audit et du test IA, outils, et **Maintenance**.

**Admin → Maintenance** ferme la plateforme le temps d’une mise à jour :
- **immédiatement** (interrupteur), ou **programmée** (début et fin : elle s’active et se termine toute seule) ;
- **message personnalisé** en français et en anglais, affiché selon la langue du visiteur, avec aperçu avant d’enregistrer ;
- **portée** : l’application seulement (le site vitrine, l’audit et le test IA gratuits restent en ligne) ou toute la plateforme ;
- les clients connectés voient un **bandeau d’annonce 7 jours avant** une maintenance programmée ;
- pendant la maintenance, **les administrateurs gardent l’accès à tout** (avec un bandeau de rappel) ; la connexion, les webhooks Stripe, les badges GEO des sites clients et les liens de désinscription continuent de fonctionner ;
- les visiteurs reçoivent une page aux couleurs de Mentazia (code 503 avec l’heure de retour, à l’heure locale du visiteur) : Google garde les pages indexées et revient plus tard. L’API répond en JSON `{"error":"maintenance"}`.

En ligne de commande, si l’interface n’est pas accessible : `sudo ./deploy/mentazia.sh maintenance on "Mise à jour en cours, retour à 15 h"`, puis `maintenance off`.

### Page « Comment ça marche » (site vitrine)
**/comment-ca-marche** (et /en/how-it-works) explique honnêtement comment Mentazia fait recommander une marque par les IA : les 4 signaux que les IA regardent, la méthode en 5 étapes (mise en place, mesure quotidienne, diagnostic, action, vérification) avec pour chacune ce que fait Mentazia et ce que fait le client, des délais réalistes et une FAQ. Données structurées HowTo et FAQ incluses, page présente dans le sitemap et le llms.txt.

### Accompagnement GEO (services en plus de l’abonnement)
Mentazia dit quoi faire ; l’accompagnement le fait pour le client : rédaction de pages, relations presse, fiches sur les sites que les IA citent, avis clients, corrections d’informations, corrections techniques.

**Les offres** (prix mensuels hors abonnement, modifiables dans `packages/config/src/geo-services.ts`) :

| Offre | EUR / USD | FCFA | Engagement |
|---|---|---|---|
| Essentiel | 490 | 290 000 | 3 mois |
| Croissance | 1 290 | 790 000 | 3 mois |
| Entreprise | sur devis | sur devis | 12 mois |

**Côté prospect** : la page **/accompagnement-geo** (et /en/geo-services) présente les offres dans la devise du visiteur et un formulaire de devis (protégé contre les robots et limité par adresse IP et par e-mail). Le prospect reçoit un accusé de réception ; votre équipe reçoit la demande par e-mail.

**Côté client** : menu **Accompagnement GEO** dans chaque marque.
- Avant toute demande, il voit le **plan d’action proposé**, calculé à partir de ses données : corrections techniques de l’audit, pages à créer pour les questions où il est absent, sites que les IA citent pour ses concurrents (presse, annuaires, réseaux).
- Il demande une offre en un clic.
- Ensuite, il suit sa mission : progression, livrables, échanges avec l’équipe.
- **Rien n’est publié sans son accord** : chaque texte lui est soumis, il le valide ou demande des modifications (avec un commentaire obligatoire).

**Côté équipe** : **Admin → Accompagnement**.
- Toutes les missions, avec un filtre par statut.
- Le statut d’une mission avance : demande reçue → proposition envoyée → en cours → en pause / terminée. Le client est prévenu par e-mail à la proposition et au démarrage.
- Prix convenu dans la devise du client, et notes internes jamais visibles par lui.
- Livrables : import du plan proposé en un clic, ou ajout à la main, avec échéances.
- Rédaction en Markdown avec aperçu, envoi au client pour validation, puis publication avec l’adresse de la page.
- Un texte validé est verrouillé ; pour le modifier, il faut le repasser en rédaction, et le client doit alors le revalider.
- Tout l’historique (statuts, commentaires, validations nominatives et horodatées) est conservé et ne peut pas être modifié.

**E-mails** : envoyés par Resend. Les demandes et les réponses des clients vont aux adresses de `GEO_SERVICES_EMAIL` (dans le `.env`), ou à défaut à tous les administrateurs.

**Méthode éthique** (affichée sur la page) : jamais de faux avis, de contenus en masse sans relecture humaine, de liens sponsorisés non signalés, ni de première place garantie.


### Référencement Google et Bing (le socle SEO du GEO)
Les IA s’appuient sur les moteurs de recherche : une page absente de Google ou de Bing a peu de chances d’être citée par ChatGPT, Copilot ou AI Overviews. Menu **Référencement** dans chaque marque.

**IndexNow (prévenir Bing immédiatement)**
- Le client met en ligne un petit fichier contenant sa clé (téléchargeable depuis la page), puis clique sur « Envoyer ». Mentazia vérifie le fichier et transmet les pages de son sitemap. Ensuite, chaque nuit, seules les pages modifiées sont renvoyées.
- Sur WordPress, rien à faire : l’extension Mentazia GEO (v1.1) publie sa propre clé et prévient Bing à chaque publication, avec un bouton « Envoyer toutes les pages à Bing maintenant ».
- Pour le site de Mentazia lui-même : `INDEXNOW_KEY` est créée automatiquement par `mentazia.sh`, le fichier est servi à la racine, et chaque mise à jour prévient Bing. Commande manuelle : `sudo ./deploy/mentazia.sh indexnow`.

**Google Search Console (positions, clics, pages indexées)** — à configurer une seule fois par vous :
1. Dans https://console.cloud.google.com : créez un projet, puis activez **Google Search Console API**.
2. IAM → Comptes de service → Créer. Puis Clés → Ajouter une clé → JSON : un fichier se télécharge.
3. Collez ce fichier dans `GOOGLE_SERVICE_ACCOUNT_JSON` (`mentazia.sh` le demande et l’encode en base64), puis redémarrez.
4. Chaque client ajoute l’adresse e-mail du compte de service (affichée sur sa page Référencement) comme **utilisateur avec accès restreint** dans sa Search Console, puis saisit sa propriété (`sc-domain:exemple.com` ou `https://www.exemple.com/`).
Mentazia lit alors : clics, impressions, position moyenne et requêtes sur 28 jours, et l’état d’indexation de ses 10 pages clés (« Indexée », « Non indexée », « Exclue », « Inconnue de Google »). Accès en lecture seule.

**Bing Webmaster Tools** — rien à configurer de votre côté : le client colle sa clé API (Bing Webmaster → Paramètres → Accès API). Elle est chiffrée (AES-256-GCM) et jamais réaffichée. Mentazia lit ses requêtes sur Bing, les pages les plus citées par d’autres sites (liens entrants) et le dernier passage de Bingbot sur ses pages clés.

**Synchronisation** : chaque nuit à 2 h 23 (heure du serveur), plus un bouton « Synchroniser » limité à une fois par minute. Les pages non indexées remontent automatiquement en tête du plan proposé dans l’Accompagnement GEO (livrable « SEO technique »).

**Audit technique : 4 contrôles de plus**
- Balise canonical (absente, multiple, relative, vers un autre site ou une autre page).
- Hreflang (codes de langue invalides, adresses relatives, page qui ne se cite pas elle-même).
- Liens cassés (jusqu’à 20 liens internes de la page d’accueil).
- **Vitesse (Core Web Vitals)** via l’API gratuite PageSpeed Insights : données réelles des visiteurs Chrome quand Google en a, sinon mesure en laboratoire. **Il faut une clé** : console.cloud.google.com → activer « PageSpeed Insights API » → Identifiants → Clé API → `PAGESPEED_API_KEY`. Sans clé, ce contrôle n’apparaît pas. L’audit public gratuit ne mesure pas la vitesse (trop lent).

La page **Référencement** a quatre onglets : **Indexation**, **Positions**, **Liens**, **Connexions** (IndexNow, Search Console, Bing).

**Indexation de tout le site** (onglet Indexation)
- Chaque page du sitemap (jusqu’à 20 000) est suivie dans un tableau, avec son état sur Google et le dernier passage de Bingbot.
- Une page qui a reçu des impressions Google ces 28 derniers jours est indexée : Mentazia la compte sans dépenser le quota d’inspection.
- Les autres sont inspectées chaque nuit, **500 au maximum par marque** (Google en autorise 2 000 par jour et par site) : d’abord les pages jamais vérifiées, puis celles modifiées depuis, puis les problèmes (revérifiés chaque semaine), puis les pages indexées (chaque mois). Un site de 3 000 pages est entièrement couvert en moins d’une semaine, puis tenu à jour.
- Bing : nombre total de pages dans son index, erreurs d’exploration, et 100 pages vérifiées par nuit.
- Filtres (à corriger, non indexées, exclues…), évolution, export CSV. Bouton « Vérifier maintenant » (50 pages, une fois toutes les 10 minutes).

**Positions sur les mots-clés** (onglet Positions) — demande un compte DataForSEO
- Jusqu’à 100 mots-clés par marque, saisis à la main ou suggérés à partir des requêtes Search Console et Bing (sans le nom de la marque).
- Pays (27 marchés, Afrique francophone en tête, deviné depuis le domaine .ci, .sn…), langue, mobile ou ordinateur.
- Relevé chaque semaine sur Google et sur Bing (top 30), avec la position des concurrents, la page classée, l’évolution, et pour Google : y a-t-il un AI Overview, et cite-t-il la marque ou ses concurrents ?
- Coût indicatif : environ 0,015 $ par mot-clé et par semaine (Google + Bing + AI Overview, mode « Live » de DataForSEO), soit 1,50 $ par semaine pour 100 mots-clés.

**Liens entrants** (onglet Liens)
- **Gratuit** : les 30 pages extérieures que les IA citent le plus pour les questions de la marque (60 derniers jours) sont lues chaque semaine. Pour chacune : lien vers la marque, mention sans lien, ou absence alors que des concurrents y figurent. Ce sont les cibles prioritaires des relations presse.
- **Index de liens DataForSEO** : domaines référents, liens, autorité sur 100, liens cassés, domaines gagnés et perdus en 30 jours, comparaison avec 5 concurrents, et la liste des sites qui font un lien vers les concurrents mais pas vers la marque. Lancé une première fois par le client (« Analyser mes liens »), puis renouvelé chaque semaine. Coût indicatif : environ 0,35 $ par marque et par semaine avec 5 concurrents.
- **Bing** : les pages du site qui reçoivent le plus de liens.

**Configurer DataForSEO** (une fois, pour toute la plateforme) : créez un compte sur https://dataforseo.com (paiement à l’usage, 50 $ minimum, sans abonnement), puis renseignez `DATAFORSEO_LOGIN` et `DATAFORSEO_PASSWORD` dans le `.env`, puis redémarrez. Ce sont les mêmes identifiants que ceux du fournisseur DataForSEO pour le suivi des IA. Sans eux, les onglets l’expliquent et la partie gratuite fonctionne quand même.

**Accompagnement GEO** : le plan proposé reprend désormais les pages non indexées, les pages citées par les IA qui nomment les concurrents mais pas la marque, les mentions sans lien, et les sites qui font un lien vers les concurrents.

**Ce qui reste hors de portée** : Google ne publie aucune API de liens entrants ; les positions sont celles d’une recherche anonyme dans le pays choisi (les résultats personnalisés d’un internaute peuvent différer).

## Fonctionnalités avancées (décembre 2026)

Le détail technique de chacune est dans `docs/features/`. Une seule migration (`0042_growth_features`) les installe toutes : elle s’applique avec la mise à jour habituelle.

**Relevés IA dans le pays de la marque**
- Chaque marque a un pays et une langue de relevé (Paramètres de la marque → « Pays et langue des relevés IA »), déduits du domaine (.ci, .sn…) sinon France. Les fournisseurs reçoivent ce pays (paramètre natif quand il existe, sinon une consigne neutre) ; chaque réponse garde le pays dans lequel elle a été relevée.
- Attention : les marques existantes passent des États-Unis au pays déduit dès le prochain relevé. Une marque anglophone en .com qui doit rester relevée aux États-Unis : choisir « États-Unis · English ».
- Copilot n’a pas de marché Afrique francophone chez Bing : il reste relevé sans localisation dans ces pays (signalé dans l’interface).

**Exactitude (erreurs des IA)** — menu « Exactitude »
- Le client remplit sa fiche (« Faits de référence », pré-remplissable depuis son site). Chaque réponse qui cite la marque est comparée à la fiche par le modèle déjà utilisé pour l’onboarding ; les erreurs sont regroupées, avec leurs sources probables, et passent seules à « corrigée » quand elles ne réapparaissent plus. Plafond : 250 vérifications par marque et par jour. Les nouvelles erreurs apparaissent dans le bilan du lundi et dans le plan de l’Accompagnement GEO.

**Trafic IA en continu** — menu « Trafic IA », onglet Installation
- Le client crée une clé de collecte, puis au choix : l’extension WordPress 1.2 (case « Trafic IA »), le script `<script src="https://app.mentazia.com/t.js">` sur un autre site, ou l’envoi de ses journaux (exemple cron fourni). Les robots sont vérifiés grâce aux plages d’adresses officielles d’OpenAI, Anthropic, Perplexity, Google, Bing et Common Crawl ; aucune adresse IP n’est conservée ; les événements bruts sont effacés après 30 jours.
- GA4 (facultatif) : activer l’API « Google Analytics Data » sur le projet du compte de service de Search Console ; le client ajoute l’e-mail du compte de service comme lecteur de sa propriété GA4.

**Outils agence et offres**
- Par marque, menu « Partage et rapports » : tableau de bord partagé en lecture seule (`/partage/…`), envoi automatique du rapport PDF (mensuel ou hebdomadaire, avec désinscription par destinataire), flux CSV/JSON pour Google Sheets et Looker Studio. Réservé aux offres Pro, Business et Agency.
- Nouvelle offre **Agency** (999 $/mois, 25 marques, 750 questions) : relancer `sudo ./deploy/mentazia.sh stripe-setup` pour créer ses prix. Nouvelle offre **Free** (1 marque, 10 questions, ChatGPT, un relevé par semaine) activée sans carte depuis le choix de l’offre ; une par personne.
- Les rapports partent via Resend (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`), au nom de l’agence. `CLIENT_REPORTS=off` coupe les envois.

**Contenus et demande réelle** — menu « Contenus »
- Demande estimée par question suivie (DataForSEO : volumes Google et volumes « IA » ; environ 0,13 $ par mois pour 100 questions), suggestions de nouvelles questions, et un agent qui rédige pages, FAQ et comparatifs sans inventer de chiffres. Le brouillon peut partir en brouillon sur WordPress (mot de passe d’application, HTTPS uniquement) ou être confié à l’équipe de l’Accompagnement GEO. Quota mensuel de rédactions selon l’offre (Free 2, Starter 5, Basic 15, Pro 40, Business 100, Agency 300).
- Pour activer les volumes « IA », activer le produit « AI Optimization » sur le compte DataForSEO.

**Achats IA** — menu « Achats IA »
- Les produits recommandés par ChatGPT, Gemini, AI Mode et AI Overviews sont extraits de chaque réponse (cartes produits quand le fournisseur les renvoie, sinon lecture prudente du texte), attribués à la marque, à un concurrent ou à une autre marque. Les cartes produits de ChatGPT chez Cloro sont une option payante : `CLORO_CHATGPT_SHOPPING=1` pour les demander.

**Extension WordPress 1.2** (à re-télécharger depuis l’audit) : version Markdown de chaque page pour les assistants IA (`/page.md`, annoncée dans la page et dans llms.txt, `llms-full.txt` en option), option désactivée par défaut pour la servir directement aux robots de réponse (jamais à Googlebot ni Bingbot), mesure du poids économisé, et suivi du trafic IA. Un nouveau contrôle de l’audit vérifie la présence d’une version Markdown.

## Deuxième vague : Kit GEO, application automatique, agents IA, laboratoire (décembre 2026)

Détails techniques dans `docs/features/` (kit-geo, application-automatique, agents-ia, labo-et-alertes, robots-ia, localisation-ia). Une migration supplémentaire (`0045_agents_kit_lab`) s’applique avec la mise à jour habituelle. Aucune nouvelle variable d’environnement obligatoire.

**Couverture mondiale** — 230 pays et territoires (États-Unis compris) et 93 langues pour les relevés IA, les positions et la demande. Le sélecteur indique, pays par pays, si chaque fournisseur localise vraiment les réponses. Cuba, l’Iran et la Corée du Nord n’ont pas de ciblage Google Ads et restent hors liste.

**Kit GEO** (en tête du menu) — plus de 70 recommandations sourcées, déclenchées par les données réelles de la marque, chacune avec ses fichiers prêts (données structurées, FAQ, pages, llms.txt, Wikidata, Google Business Profile, pack annuaires, communiqué, modèles de demande d’avis), un plan 30/60/90 jours, une checklist, la mesure de l’effet de chaque action et un ZIP avec guide par plateforme (WordPress, Wix, Shopify, Webflow, site sur mesure). Aucun appel IA pour l’analyse ; seule « Rédiger la page complète » consomme le quota de rédactions.

**Application automatique** (menu « Appliqué sur votre site ») — extension WordPress 1.3 :
1. Dans Mentazia : la marque doit avoir vérifié son site (Référencement → Connexions). Un administrateur génère un code de connexion WordPress.
2. Dans WordPress : Réglages → Mentazia GEO, coller le code, cocher « Accepter les modifications de Mentazia » (désactivé par défaut) et, seulement si souhaité, « Autoriser la publication » (sinon tout reste en brouillon).
3. Chaque changement est montré avant, vérifié après, journalisé et annulable (depuis Mentazia ou WordPress). Les demandes sont signées (HMAC, horodatage, usage unique).
Sites non WordPress : fichiers hébergés par Mentazia (llms.txt, flux, JSON-LD) et guide pas à pas par plateforme.

**Prêt pour les agents IA** (Audit technique → onglets « Prêt pour les agents IA », « Flux produits », « Brand MCP ») — score de préparation aux agents (ChatGPT agent, Google-Agent…), flux produits au format OpenAI et Google Merchant (import Shopify, WooCommerce, pages du site ou CSV, rafraîchi chaque nuit à 04:17 UTC), serveur MCP et point NLWeb propres à la marque (désactivés par défaut, lecture seule, uniquement des informations vérifiées), simulation du parcours d’achat d’un agent.

**Laboratoire** (menu « Laboratoire ») — test d’une page avant publication face aux sources que les IA citent déjà (simulation, quota mensuel selon l’offre), suivi par profils et en conversations à plusieurs tours (fournisseurs par API uniquement), prévisions à 30 jours et anomalies sur le tableau de bord, alertes par e-mail, Slack, Teams ou webhook signé, et veille des communautés citées par les IA. Slack : application « Incoming Webhooks » ; Teams : Workflows → « Envoyer des alertes webhook à un canal ».

**Robots IA** — catalogue de 40 robots et agents, vérification par signature (Web Bot Auth), plages d’IP et DNS, nouveaux modes d’installation (Cloudflare Worker et Logpush, Next.js/Vercel, Netlify, Express, PHP, Python), fraîcheur de lecture des pages, alertes (robot bloqué, chute de passages, pic d’erreurs) avec la correction exacte à appliquer.

**Menu** — regroupé en sections : Tableau de bord, Mesurer, Agir, Site et trafic, Rapports.

## Troisième vague : Edge IA, connecteurs CMS, demande IA, revenus IA, agences, preuve (décembre 2026)

Détails techniques dans `docs/features/` (edge-ia, connecteurs-cms, demande-ia, revenus-ia, portefeuille-agences, preuve-et-fiabilite). Deux migrations (`0047_third_wave`, `0048_review_fixes`) s’appliquent avec la mise à jour habituelle. Nouvelles variables, toutes facultatives : voir la fin de `.env.mentazia.example`.

**Avant d’ouvrir aux clients : lancer le banc d’essai** — `deploy/mentazia.sh smoke` teste chaque intégration configurée avec les vraies clés (fournisseurs IA, DataForSEO, Google, Bing, Cloro, Resend, Stripe, annuaires des robots), en lecture seule et à coût minimal, et dit ce qui marche, ce qui manque et ce qui a changé de format. Corriger chaque « KO » avant le lancement. Ensuite, une vérification gratuite tourne chaque jour et alerte l’opérateur (`OPERATOR_ALERT_EMAIL`). Ce banc a déjà trouvé et corrigé une erreur qui faisait échouer `mentazia.sh stripe-setup` (plus de 10 clés de prix par requête).

**Edge IA** (Site et trafic) — pour tout site, pas seulement WordPress : un intercepteur sur le CDN ou le serveur (Cloudflare Worker, Vercel/Next.js, Netlify, Fastly, nginx, Caddy, Apache) sert aux agents IA une version Markdown validée de chaque page et applique le Kit GEO (données structurées, FAQ, titres, llms.txt, robots.txt, redirections). Il laisse passer la page normale si Mentazia est lent ou indisponible. Rien n’est servi avant validation ; même information pour les humains et les robots (pas de cloaking). Netlify : `npm install --save-exact @worker-tools/html-rewriter@0.1.0-pre.19`.

**Connecteurs CMS** (Appliqué sur votre site) — application automatique native sur Shopify, Webflow, Ghost, GitHub (par demande de fusion, jamais directement sur la branche principale) et webhook signé (Contentful, Sanity, Strapi…). Pour la connexion Shopify en un clic, créer l’application publique et renseigner `SHOPIFY_API_KEY`/`SHOPIFY_API_SECRET` (procédure dans `docs/features/connecteurs-cms.md`).

**Demande IA** (Mesurer) — volumes de prompts estimés par sujet et par marché, avec intervalle et méthode affichés ; découverte de prompts à suivre classés par priorité ; présence et sources des AI Overviews et d’AI Mode. Les appels DataForSEO restent dans un budget mensuel par marque.

**Revenus IA** (Mesurer) — commandes Shopify (webhook signé), WooCommerce (extension 1.4.0) et revenus GA4 attribués aux assistants IA, sans donnée personnelle ; ROI à partir des coûts saisis ; rapport de direction mensuel en PDF. Mettre à jour l’extension WordPress en 1.4.0.

**Agences** — Portefeuille de toutes les marques clientes, audits de prospection en marque blanche (`/pitch/…`, quota mensuel selon l’offre), connecteur Looker Studio (`integrations/looker-studio`, à publier dans Apps Script), webhooks d’organisation pour Zapier et Make, nouveau rôle « client » limité à ses marques et en lecture seule.

**Preuve** — études de cas générées depuis les vraies données d’une marque, publiées seulement avec son accord (nommées ou anonymisées ; tout nom de marque ou de concurrent est refusé dans une étude anonyme) ; page `/methodologie` ; baromètre public par secteur (`BAROMETER_ENABLED=1`, panels dans `/admin/barometer`, désactivé par défaut).

**Revues** — deux revues indépendantes (sécurité, exactitude) ont relu chaque fonctionnalité ; leur soixantaine de constats est corrigée, chacun avec un test.

## Quatrième vague : référencement naturel du site mentazia.com (décembre 2026)

Détails : `docs/features/seo-du-site.md` (technique, contrôles automatiques) et **`docs/lancement-seo.md` (plan de lancement jour J → semaine 12, à suivre)**. Une migration (`0049_public_tool_counters`) s’applique avec la mise à jour habituelle. Nouvelles variables facultatives en fin de `.env.mentazia.example` : `BRAND_SAME_AS` (profils officiels), `MENTAZIA_LAUNCH_DATE`, `PRESS_CONTACT_EMAIL`, `PUBLIC_AUDIT_HOURLY_LIMIT`, `PUBLIC_AUDIT_DAILY_LIMIT`, `QUOTE_CONFIRMATION_DAILY_LIMIT`, et les clés Turnstile pour protéger l’audit et le devis.

**Ce qui est en place** — pages servies sans JavaScript (100/100 Lighthouse mobile sur les pages mesurées), titres et descriptions uniques, versions FR/EN reliées, données structurées, image de partage par page, sitemap daté par page, redirections propres et vrais 404 ; section Ressources (12 articles sourcés), 10 comparatifs datés, 21 pages pays, 5 cas d’usage, page presse ; version Markdown de chaque page, llms.txt et faits officiels pour les IA ; accessibilité WCAG AA sans violation détectée ; outils gratuits utilisables sans JavaScript et protégés (taille, débit, plafonds, anti-CSRF).

**Garde-fous** — `pnpm check:seo` dans la CI bloque toute régression (titres, descriptions, liens cassés, hreflang, JSON-LD, sitemap, pages statiques dépendant du visiteur) ; un hook Claude Code vérifie les contenus du site à chaque modification ; un test refuse toute annonce d’un moteur d’IA non suivi ou d’un nombre de moteurs différent du code.

**Avant la mise en ligne** — revérifier les pages des concurrents et archiver des captures datées (section 9 de `docs/lancement-seo.md`) ; renseigner `BRAND_SAME_AS` dès que les profils existent ; jour J : Search Console et Bing Webmaster, envoi du sitemap, IndexNow.

## Paiements : console Stripe, suivi et mobile money (décembre 2026)

Détails : `docs/features/paiements.md` (Stripe : configuration et suivi) et `docs/features/paiements-mobile-money.md` (pawaPay, Flutterwave en réserve). Migrations `0049` à `0055`, appliquées avec la mise à jour habituelle.

**Stripe, en 4 étapes** — 1) créer une clé **restreinte** avec les droits listés sur `/admin/billing` et la mettre dans `STRIPE_SECRET_KEY` (`sudo ./deploy/mentazia.sh config`) ; 2) ouvrir `/admin/billing`, cliquer « Créer le webhook » puis « Synchroniser les prix » ; 3) en clé de test, lancer `sudo ./deploy/mentazia.sh stripe-verify --wait` puis `stripe trigger customer.subscription.updated` ; 4) passer à la clé live et refaire l'étape 2 (le mode live demande « LIVE », une session récente et le mot de passe). `STRIPE_WEBHOOK_SECRET` peut ensuite être vidée. Après le premier déploiement, cliquer une fois « Rattraper depuis Stripe » sur `/admin/billing/suivi`. Resend doit être configuré, sinon ni les alertes ni les e-mails d'impayé ne partent (un bandeau le signale).

**Mobile money : pawaPay** (Stripe pour les cartes, pawaPay pour le mobile money ; Flutterwave en réserve, désactivé, seulement pour un pays que pawaPay ne couvre pas ; CinetPay retiré, ses anciens paiements restent consultables). 1) Ouvrir le compte marchand pawaPay et passer le KYB ; demander **par écrit** si Optimium Nexus, LLC (société américaine) peut collecter en XOF/XAF, quels pays et opérateurs seront ouverts, les frais, les plafonds par transaction, la devise et le délai de versement. 2) Tableau de bord **sandbox** : coller l'« Adresse des webhooks » affichée par `/admin/billing/mobile-money` dans Callback URLs, activer les callbacks signés, générer un jeton d'API. 3) Console : coller le jeton (mode Sandbox), ajouter vos organisations de test, « Tester la connexion » (pays et opérateurs lus automatiquement), « Créer une clé », l'ajouter dans pawaPay › Sécurité de l'API avec le même nom, cocher « n'accepter que les requêtes signées », puis « Clé ajoutée dans pawaPay ». 4) Paiement d'essai et parcours complet depuis une organisation de test avec les numéros de test pawaPay, remboursement, « Renvoyer le callback ». 5) Production : refaire 2 et 3 dans le tableau de bord production (jeton production, mode « Production », clé à ajouter et confirmer à nouveau), paiement réel de 100 FCFA par opérateur et son remboursement, puis « Activer » (`LIVE pawapay`). Le site public dit « mobile money sur demande » tant qu'aucun prestataire n'est actif ; `paymentMethodsSentence()` donne la phrase exacte une fois pawaPay actif.
