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
| Déploiement | `.env.mentazia.example` commenté et `docker-compose.mentazia.yml` prêt pour un VPS. |

Vérifications : lint et typage OK, plus de 2 000 tests unitaires au vert.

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

## 5. Mettre en production (VPS + Docker)

```bash
cp .env.mentazia.example .env   # remplissez toutes les valeurs
docker compose -f docker-compose.mentazia.yml up -d --build
```

Puis :

1. **Reverse proxy HTTPS** devant le port 3000 (Caddy est le plus simple : `app.mentazia.com { reverse_proxy localhost:3000 }`).
2. **Créer les offres Stripe** (une seule fois, puis après chaque changement de prix) :
   ```bash
   STRIPE_SECRET_KEY=sk_live_... pnpm -C packages/deployment exec tsx scripts/bootstrap-stripe.ts
   ```
3. **Webhook Stripe** : URL `https://app.mentazia.com/api/auth/stripe/webhook`, événements `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`. Activez Stripe Tax et les relances intelligentes.
4. **Google OAuth** : URI de redirection `https://app.mentazia.com/api/auth/callback/google`.
5. **Vous donner les droits admin** (pages `/admin` : utilisateurs, files de tâches, outils) après votre inscription :
   ```sql
   UPDATE "user" SET role = 'admin' WHERE email = 'vous@mentazia.com';
   ```

---

## 6. Tarifs

Les offres sont définies dans `packages/config/src/plans.ts` (actuellement en USD) :

| Offre | Prix/mois | Marques | Prompts | Moteurs par marque |
|---|---|---|---|---|
| Starter | 29 $ | 1 | 50 | 1 (ChatGPT) |
| Basic | 99 $ | 1 | 50 | 4 |
| Pro | 299 $ | 2 | 150 | 4 + 20 prompts premium |
| Business | 649 $ | 5 | 350 | 4 + 30 prompts premium |

Pour passer en euros ou en FCFA, ou changer les noms (ex. « Agence »), modifiez ce fichier et relancez le script Stripe.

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
