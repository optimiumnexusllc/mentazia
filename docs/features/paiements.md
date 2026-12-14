# Paiements

## Configuration

Page `/admin/billing` de la console d’administration (menu « Paiements »), réservée aux administrateurs de l’instance.

### 1. Ce que fait la page

Elle rend la connexion à Stripe simple et vérifiable, sans jamais exposer de clé :

- **État de la connexion** (lecture seule) : compte Stripe (nom, pays, identifiant), mode **test** ou **live** affiché en bandeau sur toute la largeur (couleur, icône et texte), 4 derniers caractères de la clé, type de clé (restreinte ou à accès complet), paiements et versements activés, informations demandées par Stripe, état de Stripe Tax, version d’API utilisée par le serveur. La liste des permissions minimales d’une clé restreinte est affichée.
- **Webhook en un clic** : « Créer le webhook » (ou « Réparer ») crée ou corrige l’endpoint `https://app.<domaine>/api/auth/stripe/webhook` avec exactement les événements nécessaires, conserve son secret de signature chiffré, supprime les doublons. La page signale un webhook absent, en double, désactivé, sans les bons événements, pointant vers une autre adresse, recevant tous les événements, ou créé pour une autre version d’API. Elle affiche le dernier événement reçu et le secret qui l’a vérifié. « Renouveler le secret » fait une rotation sans interruption.
- **Prix** : tableau des offres du code (`plans.ts`, `currency.ts`, module complémentaire) face aux prix Stripe, par devise (USD, EUR, FCFA BCEAO, FCFA BEAC) et par période. Les écarts sont surlignés et nommés : absent, montant différent, devise manquante, archivé, période ou devise principale différente, produit archivé. « Synchroniser » montre d’abord la liste exacte des étapes, puis exécute exactement celles-là.
- **Journal des actions** : chaque action tentée, refus compris (qui, quoi, quand, mode, avant/après), sans aucun secret.

#### Événements du webhook

Déduits du module `@better-auth/stripe` 1.7 (son gestionnaire `/stripe/webhook` n’agit que sur ces quatre types ; un test le vérifie dans les sources installées) :

| Événement | Utilité |
|---|---|
| `checkout.session.completed` | active l’abonnement payé sur Stripe Checkout |
| `customer.subscription.created` | enregistre un abonnement créé depuis le tableau de bord Stripe |
| `customer.subscription.updated` | changements d’offre et de statut, quantité du module complémentaire, relances d’impayés |
| `customer.subscription.deleted` | fin d’abonnement et e-mail de fin |

Un autre module qui aurait besoin d’autres types (journal des paiements, par exemple) les ajoute dans `EXTRA_BILLING_EVENTS` (`packages/deployment/src/billing/webhook-events.ts`) ; la page les demandera alors sur l’endpoint.

#### Priorité des secrets de signature

Le webhook vérifie chaque livraison, sur le corps brut, à temps constant, avec une tolérance de 5 minutes (SDK Stripe), en essayant dans l’ordre :

1. le secret créé par `/admin/billing`, stocké chiffré (secret-box) pour le mode de la clé (test et live séparés) ;
2. pendant 15 minutes après une rotation, le secret de l’endpoint remplacé ;
3. la variable `STRIPE_WEBHOOK_SECRET`, en secours (endpoint créé à la main).

Sans aucun secret, toutes les livraisons sont refusées.

#### Pourquoi la page recrée parfois l’endpoint

Stripe ne renvoie le secret d’un endpoint qu’à sa création, son API ne permet pas de « rouler » un secret (seul le tableau de bord le peut) et la version d’API d’un endpoint ne se change pas. Donc, si Mentazia ne connaît pas le secret de l’endpoint en place (créé à la main), s’il est sur une autre version d’API, ou lors d’une rotation, la page crée un nouvel endpoint, enregistre son secret, puis supprime l’ancien. Pendant ce court instant, un événement peut arriver deux fois, jamais zéro fois.

#### Synchronisation des prix

Même code que `deploy/mentazia.sh stripe-setup` (`packages/deployment/src/billing/catalog-sync.ts`) :

- produit ou prix manquant : créé ;
- devise manquante sur un prix : ajoutée au prix existant (les abonnés ne sont pas touchés) ;
- prix ou produit archivé avec les bons montants : réactivé ;
- montant différent (dans n’importe quelle devise), période ou devise principale différente : **nouveau prix** qui reprend la clé de recherche (`transfer_lookup_key`). Les nouveaux clients paient le nouveau montant ; **les abonnés existants restent sur l’ancien prix**, et la page indique combien d’abonnements sont concernés. Pour les faire changer, il faut modifier leur abonnement dans Stripe.

Chaque appel d’écriture à Stripe porte une clé d’idempotence dérivée de l’étape : un double clic ou une nouvelle tentative réseau ne crée rien deux fois. Si Stripe a changé entre l’aperçu et l’exécution, rien n’est fait et l’aperçu est recalculé.

#### Sécurité

- Administrateurs de l’instance seulement ; impossible en se faisant passer pour un autre utilisateur.
- Les clés `sk_`/`rk_` restent dans l’environnement : la page ne permet ni de les saisir ni de les afficher (seulement les 4 derniers caractères). Le secret du webhook n’est jamais renvoyé au navigateur ni journalisé ; les messages d’erreur sont expurgés de tout ce qui ressemble à une clé.
- **Mode live** : chaque action demande de taper `LIVE`, une connexion de moins de 10 minutes et le mot de passe du compte (vérifié par better-auth). Un administrateur qui se connecte uniquement avec Google n’a pas de mot de passe : pour lui, la connexion récente fait office de ré-authentification.
- Limite : 6 actions par administrateur et par tranche de 10 minutes.
- Journal d’audit consultable sur la page (tables `billing_audit_log` et `billing_config_webhook`).

La double authentification (plugin `twoFactor` de better-auth) n’a pas été ajoutée : elle modifie le schéma d’authentification commun et le parcours de connexion de tous les utilisateurs, ce qui dépasse cette page. La ré-authentification par mot de passe et session récente la remplace pour les actions live.

### 2. Pour l’opérateur

1. Dans Stripe, créez une **clé restreinte** (Développeurs › Clés API › Créer une clé secrète, permissions personnalisées) avec :

   | Ressource | Accès | Pour |
   |---|---|---|
   | Customers | Write | client Stripe de chaque organisation |
   | Checkout Sessions | Write | page de paiement |
   | Customer portal | Write | portail client |
   | Subscriptions | Write | changement d’offre, résiliation, module complémentaire, échéanciers |
   | Prices | Write | lecture au paiement, création à la synchronisation |
   | Products | Write | création à la synchronisation |
   | Webhook Endpoints | Write | création et réparation du webhook |
   | Tax Settings | Read | facultatif : état de Stripe Tax |

   Tout le reste : Aucun. (Noms vérifiés dans la [référence des permissions](https://docs.stripe.com/keys/permissions-reference).) La lecture des informations du compte (nom, pays) est facultative ; si la clé la refuse, la page le dit et cite le message de Stripe.
2. Mettez-la dans `STRIPE_SECRET_KEY` (`sudo ./deploy/mentazia.sh config`), redémarrez.
3. Ouvrez `https://app.<domaine>/admin/billing`, cliquez **Créer le webhook**, puis **Synchroniser**. Test et live ont chacun leur webhook et leurs prix : refaites ces deux clics après le passage à la clé live.
4. `STRIPE_WEBHOOK_SECRET` devient facultative. Une fois le webhook créé par la page et un événement reçu avec le « secret conservé », vous pouvez la vider.

Variables : `STRIPE_SECRET_KEY` (obligatoire en cloud), `STRIPE_WEBHOOK_SECRET` (facultative, secours), `APP_URL` (adresse HTTPS publique, sert à construire l’adresse du webhook), `BETTER_AUTH_SECRET` (chiffre le secret stocké : la changer oblige à recréer le webhook, ce que la page propose d’elle-même).

**Vérification de bout en bout avec une clé de test**, pendant que l’application tourne avec cette clé de test (le webhook n’accepte que les secrets du mode de sa propre clé) :

```bash
sudo ./deploy/mentazia.sh stripe-verify --wait
# ou, hors Docker, avec la même base et le même BETTER_AUTH_SECRET que l’application :
STRIPE_SECRET_KEY=rk_test_… APP_URL=https://app.<domaine> pnpm --filter @workspace/deployment stripe:verify --wait
# puis, dans un autre terminal, avec la Stripe CLI connectée au même compte :
stripe trigger customer.subscription.updated
```

Le script lit le compte, synchronise les prix deux fois (la seconde ne doit rien faire), crée ou répare le webhook, vérifie que le secret est stocké et qu’une livraison signée avec lui est acceptée, puis attend 2 minutes l’événement réel. Il refuse une clé live.

### 3. Texte marketing

- FR : « Paiements prêts en trois clics : une clé Stripe restreinte, le webhook créé et vérifié pour vous, vos prix en dollars, euros et francs CFA synchronisés, et chaque action tracée. »
- EN: “Payments ready in three clicks: a restricted Stripe key, the webhook created and checked for you, your prices in dollars, euros and CFA francs kept in sync, and every action logged.”

### 4. Limites

- Le test de bout en bout réel n’a pas pu être exécuté ici (pas d’accès réseau à Stripe) : tout est testé avec un faux client Stripe et une vraie base ; `stripe:verify` est à lancer par le propriétaire.
- La permission exacte qui permet à une clé restreinte de lire son propre compte (`GET /v1/account`) n’est pas listée dans la référence Stripe ; la page fonctionne sans.
- Le « dernier événement reçu » est celui que ce webhook a vérifié. La liste des derniers événements du journal des paiements s’affichera quand ce module sera relié.
- Le dédoublonnage des événements par identifiant (utile pendant la seconde où deux endpoints coexistent) relève du journal des événements Stripe, livré à part.
- La synchronisation ne déplace jamais les abonnés existants vers un nouveau prix.
