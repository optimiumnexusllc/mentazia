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
