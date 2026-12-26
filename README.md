<p align="center">
  <img src="apps/web/public/icons/mentazia-icon-192.png" alt="Mentazia" width="96">
</p>

<h1 align="center">Mentazia</h1>

<p align="center"><strong>Soyez la marque que l’IA recommande.</strong></p>

<p align="center">
  <a href="https://github.com/optimiumnexusllc/mentazia/actions/workflows/build.yaml"><img src="https://github.com/optimiumnexusllc/mentazia/actions/workflows/build.yaml/badge.svg" alt="Build"></a>
  <a href="https://github.com/optimiumnexusllc/mentazia/actions/workflows/deploy-checks.yml"><img src="https://github.com/optimiumnexusllc/mentazia/actions/workflows/deploy-checks.yml/badge.svg" alt="Deploy checks"></a>
  <a href="https://github.com/optimiumnexusllc/mentazia/actions/workflows/e2e.yaml"><img src="https://github.com/optimiumnexusllc/mentazia/actions/workflows/e2e.yaml/badge.svg" alt="E2E Tests"></a>
  <a href="https://github.com/optimiumnexusllc/mentazia/actions/workflows/release.yml"><img src="https://github.com/optimiumnexusllc/mentazia/actions/workflows/release.yml/badge.svg" alt="Release"></a>
  <a href="https://github.com/optimiumnexusllc/mentazia/actions/workflows/image-scan.yml"><img src="https://github.com/optimiumnexusllc/mentazia/actions/workflows/image-scan.yml/badge.svg" alt="Image scan"></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/licence-MIT-blue.svg" alt="Licence MIT"></a>
</p>

<p align="center"><a href="README.en.md">English version</a></p>

---

Vos clients ne cherchent plus seulement sur Google : ils demandent conseil à ChatGPT, Gemini, Perplexity ou Google AI Mode. **Mentazia mesure chaque jour si ces IA citent votre marque**, face à vos concurrents, d’où elles tirent leurs réponses, et vous dit quoi faire pour gagner leurs recommandations. C’est ce qu’on appelle le GEO (*Generative Engine Optimization*).

**Pour qui ?** Les marques et les agences d’**Afrique francophone d’abord** (prix en francs CFA, paiement par mobile money, relevés localisés pays par pays), puis de France et de l’international. L’interface et le site public existent en français et en anglais.

![Tableau de bord d’une marque : visibilité, part de voix, sentiment et position face aux concurrents](docs/captures/tableau-de-bord.png)

<sub>Captures prises sur des données de démonstration : marques, personnes et sites inventés (domaines en `.example`).</sub>

## Sommaire

- [Ce que fait Mentazia](#ce-que-fait-mentazia)
- [Offres et paiement](#offres-et-paiement)
- [Sécurité](#sécurité)
- [Installer sur un serveur](#installer-sur-un-serveur)
- [Documentation](#documentation)
- [Architecture](#architecture)
- [Développement local](#développement-local)
- [Tests et qualité](#tests-et-qualité)
- [Licence et crédits](#licence-et-crédits)

## Ce que fait Mentazia

### Mesurer ce que les IA disent de vous

**13 IA suivies, selon l’offre** : ChatGPT, Google AI Mode, Google AI Overviews, Bing AI Mode, Gemini, Qwen, DeepSeek, Grok, Mistral, Claude, Kimi, Meta AI et Perplexity (catalogue : [`packages/config/src/plans.ts`](packages/config/src/plans.ts)). Chaque marque suit ses propres questions (« prompts »), relevées dans le pays et la langue de son marché ([localisation des relevés](docs/features/localisation-ia.md)).

- **Visibilité** : la part des réponses qui citent la marque, prompt par prompt et IA par IA, jour après jour.
- **Part de voix** et **position** face aux concurrents.
- **Sentiment** : comment les IA décrivent la marque (positif, neutre, mitigé, négatif), avec les passages exacts.
- **Réponses** complètes de chaque IA, les **requêtes web** qu’elles ont lancées et les **sources** qu’elles citent.
- **Exactitude** : une fiche de faits de référence, et les erreurs que les IA répètent sur la marque ([exactitude](docs/features/exactitude.md)).
- **Demande IA**, **trafic IA** et **revenus IA** : ce que le marché demande aux IA, les visites des robots et des visiteurs venus des IA, et les ventes qu’elles rapportent ([demande](docs/features/demande-ia.md), [robots et trafic](docs/features/robots-ia.md), [revenus](docs/features/revenus-ia.md)). Les données payantes de DataForSEO (volumes, positions, liens) sont prises sur un **budget mensuel par marque**, réservé avant chaque appel : une fois le budget atteint, la page le dit et attend le mois suivant.

| Visibilité, prompt par prompt | Part de voix |
|---|---|
| ![Visibilité de la marque dans les IA, prompt par prompt](docs/captures/visibilite.png) | ![Part de voix face aux concurrents](docs/captures/part-de-voix.png) |
| **Un prompt suivi** | **Sentiment** |
| ![Historique d’un prompt : quelles marques les IA citent](docs/captures/prompt.png) | ![Sentiment des IA envers la marque](docs/captures/sentiment.png) |
| **Réponses des IA** | **Sources citées** |
| ![Réponses complètes des IA, avec requêtes web et marques mentionnées](docs/captures/reponses.png) | ![Sources que les IA citent](docs/captures/sources.png) |

### Agir pour être cité

- **Opportunités** : quoi créer, proposer et diffuser pour obtenir plus de citations, d’après vos réponses suivies.
- **Kit GEO** : un plan d’action à 30, 60 et 90 jours, avec les fichiers prêts à poser sur le site ([kit GEO](docs/features/kit-geo.md)).
- **Appliqué sur votre site** : chaque recommandation s’applique en un clic, avec un aperçu avant/après, par l’extension WordPress ou les connexions Shopify, Webflow, Ghost, GitHub et webhook ([application automatique](docs/features/application-automatique.md), [connecteurs](docs/features/connecteurs-cms.md)).
- **Edge IA** : un intercepteur placé devant le site (CDN ou serveur web) sert aux robots des IA une version propre et validée des pages ([Edge IA](docs/features/edge-ia.md)).
- **Contenus**, **Laboratoire** et alertes, préparation aux **agents IA** et flux produits ([contenus](docs/features/contenus-et-demande.md), [laboratoire](docs/features/labo-et-alertes.md), [agents IA](docs/features/agents-ia.md)).

| Opportunités | Edge IA |
|---|---|
| ![Rapport d’opportunités : quoi créer et où se faire citer](docs/captures/opportunites.png) | ![Edge IA : servir aux robots une version propre des pages](docs/captures/edge.png) |

### Pour les agences

Un **portefeuille** qui classe toutes les marques clientes par risque, des tableaux de bord partagés et des rapports PDF **en marque blanche**, la prospection, Looker Studio, des webhooks et une API avec serveur MCP ([agences](docs/features/agences.md), [portefeuille](docs/features/portefeuille-agences.md)). L’agence peut aussi inviter son client avec le rôle **« Client (lecture seule) »** : il consulte les marques qu’on lui ouvre, sans les réglages, et les actions qui modifient une marque lui sont présentées désactivées.

![Portefeuille d’agence : toutes les marques clientes, les plus à risque en premier](docs/captures/portefeuille.png)

### Le site public

Un site vitrine bilingue (français sans préfixe, anglais sous `/en`), rendu côté serveur pour Google, Bing et les moteurs IA, avec un **test IA gratuit**, un **audit GEO gratuit**, un baromètre public et des pages par pays, ville et secteur ([SEO du site](docs/features/seo-du-site.md)).

| Accueil | Tarifs |
|---|---|
| ![Accueil du site public](docs/captures/accueil.png) | ![Page tarifs, en francs CFA](docs/captures/tarifs.png) |

## Offres et paiement

Une offre **gratuite** sans carte bancaire (1 marque, 10 prompts, ChatGPT, une mesure par semaine), puis cinq offres sans engagement. L’annuel vaut 10 mois. Les prix en francs CFA sont fixés pour le marché local, ce ne sont pas des conversions.

| Offre | FCFA / mois | USD ou EUR / mois | Marques | Prompts | IA au choix par marque |
|---|---|---|---|---|---|
| Starter | 15 000 | 29 | 1 | 50 | ChatGPT |
| Basic | 49 000 | 99 | 1 | 50 | 4 parmi 10 |
| Pro | 149 000 | 299 | 2 | 150 (+ 20 suivis premium) | 4 parmi 10 |
| Business | 325 000 | 649 | 5 | 350 (+ 30 suivis premium) | 4 parmi 10 |
| Agency | 499 000 | 999 | 25 | 750 (+ 50 suivis premium) | 4 parmi 10 |

<sub>Source : [`packages/config/src/plans.ts`](packages/config/src/plans.ts) et [`packages/config/src/currency.ts`](packages/config/src/currency.ts). Les suivis premium interrogent Claude, ChatGPT, Grok, Meta AI et Perplexity avec leur recherche web.</sub>

- **Carte bancaire avec Stripe**, en USD, EUR, FCFA BCEAO (XOF) ou FCFA BEAC (XAF) ; la devise suit le pays du visiteur et reste modifiable ([paiements](docs/features/paiements.md)).
- **Mobile money avec pawaPay** (Flutterwave en réserve) : l’offre se paie d’avance pour 1, 3, 6 ou 12 mois, en francs CFA, avec les portefeuilles ouverts sur le compte pawaPay dans chaque pays des zones UEMOA et CEMAC (Orange Money, MTN MoMo, Wave, Moov…). Rien ne se renouvelle tout seul ; des rappels partent avant la fin de la période ([mobile money](docs/features/paiements-mobile-money.md)).

![Paiement par mobile money, en francs CFA](docs/captures/mobile-money.png)

## Sécurité

- **Second facteur obligatoire pour les administrateurs** de l’instance (application d’authentification et codes de secours), proposé à tous les comptes.
- **Effacement d’une organisation** par ses administrateurs (nom de l’organisation et mot de passe), ou par l’opérateur sur demande : marques, réponses, membres et clés partent en une transaction, l’abonnement Stripe est résilié, les pièces de facturation restent ([sécurité](docs/features/securite.md#effacement-dune-organisation-droit-à-leffacement)).
- **Consentement aux cookies** sur les instances hébergées par Mentazia : aucun traceur ni outil tiers ne se charge avant le choix du visiteur ([SEO du site](docs/features/seo-du-site.md)).
- **Journal de sécurité** (audit) des actions sensibles, clés d’API rattachées à leur créateur et expirant au plus tard après un an, connexions MCP en lecture seule par défaut ([sécurité](docs/features/securite.md)).
- **Images signées** : chaque version est construite par GitHub Actions, analysée par Trivy (une faille critique corrigeable bloque la publication ; le flux *Image scan* refait la même analyse sur `main` avant de publier), livrée avec SBOM et provenance, et signée avec cosign ; le serveur refuse une image dont la signature ne correspond pas ([livraison](docs/exploitation/livraison.md)).
- **Sauvegardes chiffrées** avec restic (AES-256), sur le serveur et dans un stockage objet hors du serveur, avec une commande de vérification (`backup verify`) ([sauvegardes](docs/exploitation/sauvegardes.md)).
- Serveur durci à l’installation : pare-feu, fail2ban, mises à jour de sécurité automatiques, HTTPS par Caddy ; rôle de base de données restreint pour l’application.

Pour signaler une faille : [SECURITY.md](SECURITY.md).

## Installer sur un serveur

Un VPS **Ubuntu 22.04 ou 24.04, ou Debian 12** (2 processeurs, 4 Go de RAM conseillés, 20 Go de disque), un nom de domaine. Dès qu’une version est publiée (en un clic : *Actions* → *Create release*, voir [livraison](docs/exploitation/livraison.md#2-publier-une-version-sur-github) ; le workflow [`release.yml`](.github/workflows/release.yml) construit, analyse et signe les images), une seule commande suffit :

```bash
curl -fsSL https://github.com/optimiumnexusllc/mentazia/releases/latest/download/get.sh | sudo bash
```

**Une seule fois, après la première publication** : GitHub crée les quatre paquets d’images (`mentazia-web`, `mentazia-worker`, `mentazia-migrate`, `mentazia-tools`) en privé, et le serveur ne peut pas les télécharger. Rendez chacun public (*Packages* → le paquet → *Package settings* → *Change visibility* → *Public*), ou donnez au serveur un jeton `read:packages` ([marche à suivre](docs/exploitation/livraison.md#une-seule-fois--rendre-les-images-accessibles-au-serveur)). Sinon l’installation s’arrête sur « Accès refusé par le registre » ; relancer la même commande reprend une installation inachevée.

Variante recommandée : **télécharger, lire, puis exécuter**, pour voir ce qui va tourner en root :

```bash
curl -fsSLO https://github.com/optimiumnexusllc/mentazia/releases/latest/download/get.sh
less get.sh
sudo bash get.sh
```

`get.sh` vérifie la somme SHA-256 de l’archive et la signature cosign du fichier de sommes avant d’installer quoi que ce soit dans `/opt/mentazia`, puis lance l’assistant d’installation (Docker, pare-feu, configuration, certificats, compte administrateur, première sauvegarde). Détails et installation depuis le code source : [docs/exploitation/installation.md](docs/exploitation/installation.md).

### Mise en service

```bash
sudo /opt/mentazia/deploy/mentazia.sh go-live
```

`go-live` vérifie DNS, HTTPS, compte administrateur, réglages de sécurité, Stripe, pawaPay, e-mails, sauvegardes, supervision et référencement, et dit quoi faire pour chaque point restant. Son dernier rapport s’affiche aussi dans la console d’administration ([mise en service](docs/exploitation/mise-en-service.md)).

![Console d’administration : état de l’instance](docs/captures/admin-instance.png)

## Documentation

| Sujet | Document |
|---|---|
| Lancer la plateforme : comptes à ouvrir, tarifs, réglages | [LANCEMENT.md](LANCEMENT.md) |
| Installer, mettre à jour, durcir | [docs/exploitation/installation.md](docs/exploitation/installation.md) |
| Publier une version, revenir en arrière | [docs/exploitation/livraison.md](docs/exploitation/livraison.md) |
| Mise en service (`go-live`) | [docs/exploitation/mise-en-service.md](docs/exploitation/mise-en-service.md) |
| Sauvegardes et reprise après sinistre | [docs/exploitation/sauvegardes.md](docs/exploitation/sauvegardes.md) |
| Supervision du serveur | [docs/exploitation/supervision.md](docs/exploitation/supervision.md) |
| Lancement SEO et GEO du site | [docs/lancement-seo.md](docs/lancement-seo.md) |
| Fonctionnalités, une note par sujet | [docs/features/](docs/features/) |

## Architecture

Un monorepo **pnpm + Turborepo**, **Node.js 24**, **TypeScript** et **PostgreSQL**.

| Dossier | Rôle |
|---|---|
| [`apps/web`](apps/web) | Application et site public (TanStack Start, React 19, Vite) |
| [`apps/worker`](apps/worker) | Tâches de fond pg-boss : relevés IA, analyse des mentions, rapports |
| [`apps/cli`](apps/cli), [`apps/www`](apps/www) | Hérités d’Elmo (CLI Docker Compose, site et documentation d’Elmo) ; le déploiement de Mentazia passe par `deploy/` |
| [`packages/lib`](packages/lib) | Logique partagée, schéma et migrations Drizzle |
| [`packages/config`](packages/config) | Offres, devises, mobile money, variables d’environnement |
| [`packages/deployment`](packages/deployment) | Modes de déploiement, authentification, facturation Stripe, e-mails |
| [`packages/i18n`](packages/i18n), [`packages/ui`](packages/ui) | Traductions français/anglais, composants d’interface |
| [`deploy`](deploy), [`docker`](docker) | Installation sur serveur, sauvegardes, supervision, images Docker |
| [`integrations`](integrations) | Extension WordPress, connecteur Looker Studio |
| [`e2e`](e2e) | Tests de bout en bout Playwright |

## Développement local

```bash
pnpm install
cp .env.mentazia.example .env      # puis adaptez-le (voir ci-dessous)
cp .env apps/web/.env
pnpm --filter @workspace/lib exec drizzle-kit migrate
pnpm --filter @workspace/web dev       # http://localhost:3000
pnpm --filter @workspace/worker dev    # dans un second terminal
```

Sans aucune clé d’API : `DEPLOYMENT_MODE=local`, `SCRAPE_TARGETS=stub:stub`, `ONBOARDING_LLM_TARGET=stub:stub` et `TYPESAFE_API_KEY=stub` donnent des réponses factices ([LANCEMENT.md, § 4](LANCEMENT.md)).

**Captures du README** : `pnpm readme:captures` construit l’application si besoin, crée une base jetable remplie de données de démonstration inventées, photographie les pages en français et réécrit [`docs/captures/`](docs/captures/) avec leur [`manifest.json`](docs/captures/manifest.json), puis supprime la base. `pnpm readme:captures --only tarifs,sentiment` ne refait que certaines pages.

## Tests et qualité

```bash
pnpm lint                               # Biome : format et règles (CI)
pnpm turbo check-types                  # TypeScript
pnpm turbo test                         # tests unitaires (Vitest)
pnpm -C apps/web test:integration       # intégration, sur une base PostgreSQL de test
pnpm test:scripts                       # scripts de livraison et de contrôle
node scripts/readme/check.mjs           # chaque image et lien relatif du README existe
pnpm check:seo                          # SEO de chaque page du site public (après un build)
```

En intégration continue : [`build.yaml`](.github/workflows/build.yaml) (lint, types, tests unitaires et d’intégration, build, SEO, Storybook), [`deploy-checks.yml`](.github/workflows/deploy-checks.yml) (kit de déploiement), [`e2e.yaml`](.github/workflows/e2e.yaml) (tous les modes de déploiement dans Docker), [`mode-compat.yaml`](.github/workflows/mode-compat.yaml) et [`license-check.yaml`](.github/workflows/license-check.yaml). Toutes les actions sont épinglées par empreinte de commit (`bash .github/scripts/check-pinned-actions.sh`).

## Licence et crédits

Mentazia est distribué sous **licence MIT** ([LICENSE.md](LICENSE.md)).

Mentazia est construit à partir d’[Elmo](https://github.com/elmohq/elmo), plateforme open source de visibilité dans les IA, elle aussi sous licence MIT. Merci à ses auteurs. La documentation technique d’origine est conservée dans [docs-elmo-README.md](docs-elmo-README.md).

## Contact

Mentazia est édité par **Optimium Nexus, LLC**. Écrivez-nous à [contact@mentazia.com](mailto:contact@mentazia.com).
