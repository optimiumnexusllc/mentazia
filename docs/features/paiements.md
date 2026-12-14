# Paiements

Console d’administration de la facturation Stripe de l’instance (abonnements Mentazia Cloud). Deux pages : **Configuration** (connexion, webhook, prix) et **Suivi** (chiffres, journal, alertes).

## Suivi des paiements

Page **/admin/billing/suivi** (menu d’administration « Paiements › Suivi »), réservée aux administrateurs de l’instance.

### 1. Ce que fait la fonctionnalité, en français simple

- **Revenu récurrent mensuel (MRR) par devise** : dollars, euros et francs CFA restent séparés. Un abonnement annuel compte pour un douzième de son prix par mois, les modules premium en plus sont inclus, les remises permanentes ou encore en cours sont déduites (une remise « une seule fois » ne l’est pas). Les abonnements actifs et en retard de paiement comptent ; les essais non. Un total « ≈ en euros » n’apparaît que si un taux daté existe : parité fixe pour le franc CFA, taux de référence BCE (stockés par la tâche Revenus) pour le dollar ; une devise sans taux est nommée et laissée de côté.
- **Abonnés par offre et par période** (mensuel/annuel), avec actifs, essais et retards.
- **Nouveaux abonnements, résiliations et taux d’attrition du mois** : attrition = abonnements terminés pendant le mois ÷ abonnements payants au 1er du mois. Un essai non transformé n’est pas compté comme une résiliation.
- **Paiements échoués et relances en cours** : factures échouées du mois, et pour chaque abonnement en retard ou impayé le montant dû, le nombre de tentatives et la date du prochain essai de Stripe. Le client, lui, reçoit déjà les e-mails de relance existants (`dunning.ts`) ; rien n’est envoyé en double.
- **Remboursements du mois** (par devise) et **litiges ouverts** avec leur **date limite de réponse** (badge quand il reste 3 jours ou moins).
- **Renouvellements des 30 prochains jours** (montant prévu hors taxes et proratas) et **essais qui se terminent** dans les 14 jours.
- **Journal des événements Stripe** : chaque événement reçu, une seule fois même si Stripe le renvoie, avec son type, son montant en unités de la devise, l’organisation liée, le statut de traitement (traité / en échec avec l’erreur / noté seulement) et les dates Stripe et de réception. Filtres par famille et par statut.
- **Fiche client** (clic sur une organisation) : offre, statut, revenu mensuel, fin de période et d’essai, factures (lues chez Stripe, gardées 5 minutes en mémoire, lien vers la facture), événements, et lien direct vers le client dans le tableau de bord Stripe, en mode test ou production selon les données.
- **Rattraper depuis Stripe** : relit les événements des 30 derniers jours par l’API et ajoute ceux que le webhook a manqués, puis relit le tarif des abonnements en cours qui n’en ont pas. Relancer ne crée aucun doublon.
- **Exports CSV** pour la comptabilité : événements d’une période (une ligne par événement Stripe, montant décimal et en unités mineures, devise, numéro de facture) et abonnements (offre, statut, devise, revenu mensuel, dates). Les cellules qui ressembleraient à une formule de tableur sont neutralisées.
- **Alertes e-mail à l’opérateur** : litige ouvert (une fois par litige), rafale de paiements échoués, et silence du webhook (aucun événement depuis plusieurs jours alors que des abonnements tournent : le webhook est probablement cassé). Un bandeau rouge le signale aussi en haut de la page, avec les abonnements dont la date de renouvellement est passée sans nouvelles de Stripe.

### Événements traités

Le module `@better-auth/stripe` continue d’écrire seul le statut des abonnements (`checkout.session.completed`, `customer.subscription.created/updated/deleted`). Le suivi se branche sur son point d’extension `onEvent`, appelé après lui pour chaque événement à la signature vérifiée, et :

- journalise **tous** les événements reçus (ceux qui ne servent pas au suivi sont « notés seulement ») ;
- lit en plus, sans rien modifier chez le client : `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.upcoming`, `invoice.finalization_failed`, `charge.refunded`, `charge.dispute.created/updated/closed/funds_withdrawn`, `radar.early_fraud_warning.created`, `customer.subscription.trial_will_end/paused/resumed` ;
- garde, pour chaque abonnement Stripe, sa devise, ses lignes de prix et ses remises (table `billing_subscription_prices`), car la table `subscription` de better-auth n’a ni montant ni devise. Un événement plus ancien n’écrase jamais un plus récent.

Le traitement est idempotent (identifiant d’événement Stripe unique) ; un événement dont le traitement a échoué est retenté à la livraison suivante. Une erreur du journal n’atteint jamais Stripe : le webhook répond 200 et l’erreur est écrite dans les journaux du serveur.

Données gardées : identifiants Stripe (événement, objet, client, abonnement), type, montant en unités mineures, devise, statut, numéro de facture, nombre de tentatives, dates, motif et échéance d’un litige. **Jamais** de numéro ou marque de carte, de nom, d’e-mail ni d’adresse du client.

### 2. Pour l’opérateur

1. Rien à installer : les tables `billing_events`, `billing_subscription_prices`, `billing_alerts`, `billing_backfill_runs` arrivent avec la migration.
2. Le webhook Stripe existant (`/api/auth/stripe/webhook`) doit aussi envoyer les événements lus par le suivi. Dans Stripe › Développeurs › Webhooks, cocher en plus de ceux du module : `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.upcoming`, `invoice.finalization_failed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `radar.early_fraud_warning.created`, `customer.subscription.trial_will_end`, `customer.subscription.paused`, `customer.subscription.resumed` (la page Configuration le fait en un clic).
3. Après la mise en service (ou une panne du webhook), cliquer **Rattraper depuis Stripe** : les abonnements créés avant le journal obtiennent leur tarif, et le MRR devient complet. Tant qu’un abonnement n’a pas de tarif connu, la page le dit et il n’est pas compté.
4. La clé Stripe du serveur (`STRIPE_SECRET_KEY`) doit permettre en lecture : Events, Subscriptions, Invoices, Charges. Une clé restreinte (`rk_…`) suffit.

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `OPERATOR_ALERT_EMAIL` | destinataires des alertes (virgules) ; vide = administrateurs de l’instance | — |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | envoi des alertes ; sans eux, aucune alerte ne part (et elle reste en attente) | — |
| `BILLING_FAILED_BURST_THRESHOLD` | nombre de paiements échoués qui déclenche l’alerte de rafale | 3 |
| `BILLING_FAILED_BURST_HOURS` | fenêtre de la rafale, en heures | 24 |
| `BILLING_SILENCE_DAYS` | jours sans événement du webhook avant l’alerte, si des abonnements tournent | 7 |
| `BILLING_WATCH_DISABLED` | `1` coupe la tâche horaire | — |

La tâche worker `billing-watch` tourne chaque heure (à :23) en mode cloud quand `STRIPE_SECRET_KEY` est défini. Un litige déclenche aussi la vérification dès sa réception. Chaque alerte n’est envoyée qu’une fois (table `billing_alerts`) ; si aucun e-mail n’a pu partir, elle est retentée à l’heure suivante.

### 3. Texte marketing

- **FR** : Mentazia suit ses propres abonnements comme une équipe financière : revenu récurrent par devise sans conversion inventée, attrition, relances, litiges avec leur échéance, et un journal Stripe complet exportable pour le comptable.
- **EN** : Mentazia tracks its own subscriptions like a finance team: recurring revenue per currency with no made-up conversion, churn, dunning, disputes with their deadlines, and a complete Stripe log your accountant can export.

### 4. Limites honnêtes

- Le MRR est calculé depuis les prix des abonnements, pas depuis l’argent encaissé : taxes, proratas et crédits n’y sont pas. Une remise envoyée par Stripe sous forme d’identifiant seul est relue chez Stripe ; si cette lecture échoue, l’événement est marqué en échec et retenté.
- Les nouveaux abonnements et l’attrition reposent sur les dates de début et de fin connues du journal : un abonnement jamais vu par le webhook ni par le rattrapage n’y figure pas.
- Stripe ne garde les événements que 30 jours : une panne plus longue ne peut pas être rattrapée entièrement. Le rattrapage s’arrête à 5 000 événements par passage (relancer pour continuer).
- Le rattrapage complète le journal et les tarifs, **pas le statut des abonnements** (seul le webhook l’écrit). Après une panne, renvoyer les événements d’abonnement depuis le tableau de bord Stripe pour remettre les statuts à jour.
- Les remboursements sont comptés quand Stripe envoie `charge.refunded` ; la contestation d’un litige se fait dans le tableau de bord Stripe, pas dans Mentazia.
- L’alerte de silence peut se déclencher à tort sur une très petite base d’abonnés sans aucun mouvement pendant `BILLING_SILENCE_DAYS` jours : augmenter la valeur dans ce cas.

## Configuration

Page `/admin/billing` de la console d’administration (menu « Paiements »), réservée aux administrateurs de l’instance.

### 1. Ce que fait la page

Elle rend la connexion à Stripe simple et vérifiable, sans jamais exposer de clé :

- **État de la connexion** (lecture seule) : compte Stripe (nom, pays, identifiant), mode **test** ou **live** affiché en bandeau sur toute la largeur (couleur, icône et texte), 4 derniers caractères de la clé, type de clé (restreinte ou à accès complet), paiements et versements activés, informations demandées par Stripe, état de Stripe Tax, version d’API utilisée par le serveur. La liste des permissions minimales d’une clé restreinte est affichée.
- **Webhook en un clic** : « Créer le webhook » (ou « Réparer ») crée ou corrige l’endpoint `https://app.<domaine>/api/auth/stripe/webhook` avec exactement les événements nécessaires, conserve son secret de signature chiffré, supprime les doublons. La page signale un webhook absent, en double, désactivé, sans les bons événements, pointant vers une autre adresse, recevant tous les événements, ou créé pour une autre version d’API. Elle affiche le dernier événement reçu et le secret qui l’a vérifié. « Renouveler le secret » fait une rotation sans interruption.
- **Prix** : tableau des offres du code (`plans.ts`, `currency.ts`, module complémentaire) face aux prix Stripe, par devise (USD, EUR, FCFA BCEAO, FCFA BEAC) et par période. Les écarts sont surlignés et nommés : absent, montant différent, devise manquante, archivé, période ou devise principale différente, produit archivé. « Synchroniser » montre d’abord la liste exacte des étapes, puis exécute exactement celles-là.
- **Journal des actions** : chaque action tentée, refus compris (qui, quoi, quand, mode, avant/après), sans aucun secret.

#### Événements du webhook

L’endpoint est abonné à l’union de deux listes (22 types, `requiredWebhookEventTypes()` dans `packages/deployment/src/billing/webhook-events.ts`) :

- les quatre types sur lesquels agit le module `@better-auth/stripe` 1.7 (un test le vérifie dans ses sources installées) :

  | Événement | Utilité |
  |---|---|
  | `checkout.session.completed` | active l’abonnement payé sur Stripe Checkout |
  | `customer.subscription.created` | enregistre un abonnement créé depuis le tableau de bord Stripe |
  | `customer.subscription.updated` | changements d’offre et de statut, quantité du module complémentaire, relances d’impayés |
  | `customer.subscription.deleted` | fin d’abonnement et e-mail de fin |

- les types enregistrés par le suivi des paiements (`TRACKED_EVENT_TYPES` de `@workspace/lib/billing/extract` : factures payées ou en échec, litiges, remboursements, alertes de fraude, pauses d’abonnement…).

Ajouter un type à `TRACKED_EVENT_TYPES` suffit : la page signalera l’événement manquant et « Réparer » l’ajoutera à l’endpoint. `stripe-setup` affiche la même liste.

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
- Le « dernier événement reçu » vient de deux sources : la dernière livraison vérifiée par ce webhook (avec le secret utilisé) et les derniers événements du journal des paiements (`lastBillingEvents`, `lastWebhookEventAt`).
- Pendant la seconde où deux endpoints coexistent (création puis suppression de l’ancien), un événement peut arriver deux fois : le journal des paiements l’ignore grâce à son identifiant ; les traitements de better-auth sont déjà tolérants aux répétitions.
- La synchronisation ne déplace jamais les abonnés existants vers un nouveau prix.
