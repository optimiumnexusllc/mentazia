# Paiements

Console d’administration de la facturation Stripe de l’instance (abonnements Mentazia Cloud). Deux pages : **Configuration** (connexion, webhook, prix) et **Suivi** (chiffres, journal, alertes).

## Suivi des paiements

Page **/admin/billing/suivi** (menu d’administration « Paiements › Suivi »), réservée aux administrateurs de l’instance.

### 1. Ce que fait la fonctionnalité, en français simple

- **Tout est lu dans le mode de la clé du serveur** : avec une clé live, seuls les abonnements, événements, alertes et exports live comptent ; avec une clé de test, seuls ceux de test. Les deux ne se mélangent jamais, même dans une base qui a connu les deux.
- **Revenu récurrent mensuel (MRR) par devise** : dollars, euros et francs CFA restent séparés. Le montant d’un abonnement est lu **dans sa devise** : un abonnement Starter payé en FCFA compte son prix FCFA (option de devise du prix Stripe), jamais son équivalent en dollars ; idem pour une remise en montant fixe. Quand Stripe n’a pas envoyé ces montants, l’abonnement est relu chez Stripe ; tant qu’ils restent inconnus, il est compté « sans tarif connu » plutôt qu’avec un faux montant. Un abonnement annuel compte pour un douzième de son prix par mois, les modules premium en plus sont inclus, les remises permanentes ou encore en cours sont déduites (une remise « une seule fois » ne l’est pas). Les abonnements actifs et en retard de paiement comptent ; les essais non. Un total « ≈ en euros » n’apparaît que si un taux daté existe : parité fixe pour le franc CFA, taux de référence BCE (stockés par la tâche Revenus) pour le dollar ; une devise sans taux est nommée et laissée de côté.
- **Abonnés par offre et par période** (mensuel/annuel), avec actifs, essais et retards.
- **Nouveaux abonnements, résiliations et taux d’attrition du mois** : attrition = abonnements terminés pendant le mois ÷ abonnements payants au 1er du mois. Un essai non transformé n’est pas compté comme une résiliation, ni un abonnement dont le premier paiement n’a jamais abouti (`incomplete`, `incomplete_expired`).
- **Paiements échoués et relances en cours** : factures échouées du mois, et pour chaque abonnement en retard ou impayé le montant dû, le nombre de tentatives et la date du prochain essai de Stripe. Le client, lui, reçoit les e-mails de relance (`dunning.ts`) : **un seul par événement Stripe**, même si Stripe le livre plusieurs fois (nouvelles tentatives, deux webhooks pendant une rotation) ; la clé de l’e-mail est réservée en base avant l’envoi, et libérée si aucun e-mail n’a pu partir, pour qu’une livraison suivante réessaie.
- **Remboursements du mois** (par devise) et **litiges ouverts** avec leur **date limite de réponse** (badge quand il reste 3 jours ou moins).
- **Renouvellements des 30 prochains jours** (montant prévu hors taxes et proratas) et **essais qui se terminent** dans les 14 jours.
- **Journal des événements Stripe** : chaque événement reçu, une seule fois même si Stripe le renvoie, avec son type, son montant en unités de la devise, l’organisation liée, le statut de traitement (traité / en échec avec l’erreur / noté seulement) et les dates Stripe et de réception. Filtres par famille et par statut.
- **Fiche client** (clic sur une organisation) : offre, statut, revenu mensuel, fin de période et d’essai, factures (lues chez Stripe, gardées 5 minutes en mémoire, lien vers la facture), événements, et lien direct vers le client dans le tableau de bord Stripe, en mode test ou production selon les données.
- **Rattraper depuis Stripe** : relit, **en arrière-plan dans le worker** (tâche `billing-backfill`), les événements des 30 derniers jours par l’API et ajoute ceux que le webhook a manqués, puis relit le tarif des abonnements en cours qui n’en ont pas (ou pas dans leur devise). Un seul rattrapage à la fois, même avec deux clics simultanés (verrou en base). La page se met à jour seule à la fin. Relancer ne crée aucun doublon. Il **ne change pas le statut des abonnements** (voir Limites).
- **Exports CSV** pour la comptabilité : événements d’une période (une ligne par événement Stripe, montant décimal et en unités mineures, devise, numéro de facture) et abonnements (offre, statut, devise, revenu mensuel, dates). Les cellules qui ressembleraient à une formule de tableur sont neutralisées.
- **Alertes e-mail à l’opérateur** : litige ouvert (une fois par litige), rafale de paiements échoués (chaque facture comptée une fois quel que soit le nombre de tentatives ; au plus une alerte par fenêtre glissante comptée depuis la précédente), et webhook muet : un abonnement en cours a dépassé sa date de renouvellement de plus d’un jour sans que l’événement arrive (des jours sans événement ne suffisent plus, une petite base peut rester calme longtemps), et **paiement à examiner** (une fois par paiement ou conflit) : paiement mobile money confirmé sans rien accorder (organisation effacée, carte qui se renouvelle déjà) ou conflit Stripe (session Checkout payée pour une organisation effacée, carte souscrite ou réactivée pendant une période prépayée), avec ce qu’il faut faire. Un bandeau rouge le signale aussi en haut de la page. Chaque alerte est **réservée en base avant l’envoi** : la vérification déclenchée par le webhook et la tâche horaire ne l’envoient jamais deux fois.
- **Bandeau « e-mails non envoyés »** quand `RESEND_API_KEY` ou `RESEND_FROM_EMAIL` manque : ni alertes ni e-mails d’impayé ne partent alors (un avertissement est aussi écrit dans les journaux du serveur).

### Événements traités

Le module `@better-auth/stripe` continue d’écrire seul le statut des abonnements (`checkout.session.completed`, `customer.subscription.created/updated/deleted`). Le suivi se branche sur son point d’extension `onEvent`, appelé après lui pour chaque événement à la signature vérifiée, et :

- journalise **tous** les événements reçus (ceux qui ne servent pas au suivi sont « notés seulement ») ;
- lit en plus, sans rien modifier chez le client : `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.upcoming`, `invoice.finalization_failed`, `charge.refunded`, `charge.dispute.created/updated/closed/funds_withdrawn`, `radar.early_fraud_warning.created`, `customer.subscription.trial_will_end/paused/resumed` ;
- garde, pour chaque abonnement Stripe, sa devise, ses lignes de prix et ses remises dans cette devise (table `billing_subscription_prices`), car la table `subscription` de better-auth n’a ni montant ni devise. Un événement plus ancien n’écrase jamais un plus récent ; un abonnement relu chez Stripe est daté du moment de la lecture (et non de l’événement qui l’a déclenchée) ;
- enregistre l’identifiant des prix du catalogue que nomment les événements d’abonnement (métadonnée `elmo_price_key`), pour les reconnaître même sans clé de recherche.

Le traitement est idempotent (identifiant d’événement Stripe unique) ; un événement dont le traitement a échoué est retenté à la livraison suivante. Une erreur du journal n’atteint jamais Stripe : le webhook répond 200 et l’erreur est écrite dans les journaux du serveur.

Données gardées : identifiants Stripe (événement, objet, client, abonnement), type, montant en unités mineures, devise, statut, numéro de facture, nombre de tentatives, dates, motif et échéance d’un litige. **Jamais** de numéro ou marque de carte, de nom, d’e-mail ni d’adresse du client.

### 2. Pour l’opérateur

1. Rien à installer : les tables `billing_events`, `billing_subscription_prices`, `billing_alerts`, `billing_backfill_runs` et `billing_catalog_prices` arrivent avec les migrations. Le worker doit tourner (il exécute le rattrapage, tâche `billing-backfill`, en mode cloud avec `STRIPE_SECRET_KEY`).
2. Le webhook Stripe existant (`/api/auth/stripe/webhook`) doit aussi envoyer les événements lus par le suivi. Dans Stripe › Développeurs › Webhooks, cocher en plus de ceux du module : `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.upcoming`, `invoice.finalization_failed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `radar.early_fraud_warning.created`, `customer.subscription.trial_will_end`, `customer.subscription.paused`, `customer.subscription.resumed` (la page Configuration le fait en un clic).
3. Après la mise en service (ou une panne du webhook), cliquer **Rattraper depuis Stripe** : les abonnements créés avant le journal obtiennent leur tarif, et le MRR devient complet. Tant qu’un abonnement n’a pas de tarif connu, la page le dit et il n’est pas compté.
4. La clé Stripe du serveur (`STRIPE_SECRET_KEY`) doit permettre en lecture : Events, Subscriptions, Invoices, Charges ; en écriture : Subscriptions (résiliation à l’effacement, d’une carte impayée à la demande du client, d’un abonnement orphelin), Invoices (annulation de la facture impayée) et Checkout Sessions (expiration à l’effacement). Une clé restreinte (`rk_…`) suffit.

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `OPERATOR_ALERT_EMAIL` | destinataires des alertes (virgules) ; vide = administrateurs de l’instance | — |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | envoi des alertes et des e-mails d’impayé ; sans eux, rien ne part (bandeau sur la page, avertissement dans les journaux) | — |
| `BILLING_FAILED_BURST_THRESHOLD` | nombre de factures en échec (distinctes) qui déclenche l’alerte de rafale | 3 |
| `BILLING_FAILED_BURST_HOURS` | fenêtre glissante de la rafale, en heures ; aussi l’écart minimal entre deux alertes de rafale | 24 |
| `BILLING_WATCH_DISABLED` | `1` coupe la tâche horaire des alertes (pas le rattrapage) | — |

`BILLING_SILENCE_DAYS` n’existe plus : l’alerte de webhook muet repose sur les renouvellements en retard.

La tâche worker `billing-watch` tourne chaque heure (à :23) en mode cloud quand `STRIPE_SECRET_KEY` est défini. Un litige ou un échec de paiement déclenche aussi la vérification dès sa réception. Chaque alerte n’est envoyée qu’une fois (clé réservée dans `billing_alerts` avant l’envoi) ; si aucun e-mail n’a pu partir, la réservation est libérée et l’alerte retentée à l’heure suivante. Une réservation dont l’envoi a été interrompu (processus arrêté) est reprise après 10 minutes.

### Droits pendant un impayé, statut périmé et réconciliation

- **Grâce d’impayé (`past_due`) : 7 jours depuis le début de la période impayée.** Au renouvellement, Stripe fait avancer la période même si la facture échoue ; la grâce se mesure donc depuis `period_start` (le début de la période non payée), plus depuis la fin de période que Stripe vient de repousser d’un mois ou d’un an. Après 7 jours, le suivi passe **en pause** (données consultables, rien ne tourne) jusqu’au paiement, comme l’annonce l’e-mail d’impayé. Sans `period_start`, la fin de période sert de repère ; sans aucune date, l’abonnement reste en grâce.
- **Statut « actif » périmé.** Le module better-auth écrit les événements dans leur ordre d’arrivée et répond 200 même quand son traitement échoue : un événement perdu ou une ancienne livraison rejouée peut laisser « actif » un abonnement que Stripe a terminé. Deux protections :
  1. chaque heure, `billing-watch` relit chez Stripe (au plus 100 lignes par passage, une à une) les abonnements « actifs », « en essai » ou « en retard » dont la période est finie depuis plus d’une heure, ainsi que tout autre abonnement en cours jamais relu ou relu il y a plus de 7 jours (une résiliation immédiate dont le webhook s’est perdu est ainsi rattrapée en une semaine au plus, pas à la fin de la période), et réécrit statut, période, résiliation programmée, offre et module premium comme le ferait le webhook (`packages/deployment/src/billing/reconcile.ts`). Une ligne changée entre-temps par le webhook n’est pas réécrite. Chaque correction est écrite dans les journaux du worker (`[billing] reconciled …`) ; une ligne que la clé ne peut pas lire (autre mode, compte supprimé) est laissée telle quelle, journalisée et redemandée au plus une fois par jour. Chaque essai est noté dans `billing_reconcile_attempts` et le passage commence par les lignes relues il y a le plus longtemps : des lignes illisibles ne peuvent pas accaparer le lot ;
  2. en défense, un abonnement « actif » ou « en essai » dont la période est finie depuis **plus de 7 jours** est traité comme **en pause** dans les droits (jamais comme résilié : un client dont seul l’événement de renouvellement s’est perdu n’est pas coupé, et la réconciliation le rétablit à l’heure suivante).

### Module premium et changements d’offre : payés avant d’être accordés

- **Hausse du module premium** (app) : l’article est modifié avec `proration_behavior: always_invoice` et `payment_behavior: error_if_incomplete`. Stripe facture et prélève la différence tout de suite ; si le paiement échoue, Stripe refuse la modification, la quantité enregistrée ne change pas et l’utilisateur voit « Le paiement … a été refusé ». Une **baisse** reste créditée sur la prochaine facture (`create_prorations`).
- **Changement d’offre** : il passe par le portail client Stripe, qui applique le prorata de sa configuration par défaut. Une configuration sans prorata accorderait l’offre supérieure sans la faire payer avant l’échéance. La synchronisation des prix (page Configuration, `stripe-setup`) vérifie donc la configuration par défaut du portail et la règle sur « facturer immédiatement le prorata » (`always_invoice`) si besoin. Si aucun portail n’est enregistré dans Stripe, ou si sa configuration est illisible, un **avertissement bloquant** s’affiche dans la carte des prix, `stripe-verify` échoue et l’assistant de mise en production (`go-live`) signale un bloquant « Stripe : portail client » : enregistrez le portail dans le tableau de bord Stripe (Paramètres › Facturation › Portail client), puis synchronisez.
- **Carte et période prépayée mobile money** : annuler la résiliation d’une carte est refusé tant qu’une période prépayée est payée (elle démarre à la fin de la carte), et un nouveau Checkout l’est aussi tant qu’un paiement mobile money peut encore être confirmé. Si le client réactive quand même la carte depuis le portail Stripe, ou paie une session Checkout ouverte avant sa période prépayée, un événement « conflit Stripe » est écrit au journal mobile money et l’opérateur reçoit une alerte « paiement à examiner ». Une session payée pour une organisation effacée voit son abonnement résilié dès la réception du webhook (`checkout.session.completed`), avec la même alerte. Règle complète : `paiements-mobile-money.md`.

### Écran des offres

`/choose-plan` affiche les prix dans la devise choisie par le visiteur, sinon celle de son fuseau horaire ; un sélecteur (USD, EUR, FCFA BCEAO, FCFA BEAC) permet d’en changer, et le choix est mémorisé. L’offre gratuite n’y est proposée qu’à une personne qui ne l’a pas déjà prise pour une autre organisation ; sinon l’encart l’explique et ne montre pas de bouton. Les refus du module Stripe de better-auth (client Stripe impossible à créer, e-mail non vérifié, offre déjà souscrite…) s’affichent traduits.

### Retour de Stripe Checkout

La page `/choose-plan?status=success` ne croit pas l’adresse de retour : elle affiche « Nous attendons la confirmation du paiement par Stripe » et interroge le serveur toutes les 2 secondes pendant une minute. Une fois l’abonnement enregistré par le webhook, elle entre dans l’application. Sinon (délai dépassé ou serveur injoignable), elle l’annonce honnêtement (« Paiement pas encore confirmé ») avec un bouton « Vérifier à nouveau ». La conversion publicitaire « achat » est envoyée une seule fois par abonnement et par navigateur, avec le montant de la première facture **dans la devise payée** (FCFA, euros ou dollars, remises déduites) tel que le webhook l’a enregistré ; sans ce montant, elle part sans valeur plutôt qu’avec une valeur fausse.

### 3. Texte marketing

- **FR** : Mentazia suit ses propres abonnements comme une équipe financière : revenu récurrent par devise sans conversion inventée, attrition, relances, litiges avec leur échéance, et un journal Stripe complet exportable pour le comptable.
- **EN** : Mentazia tracks its own subscriptions like a finance team: recurring revenue per currency with no made-up conversion, churn, dunning, disputes with their deadlines, and a complete Stripe log your accountant can export.

### 4. Limites honnêtes

- Le MRR est calculé depuis les prix des abonnements, pas depuis l’argent encaissé : taxes, proratas et crédits n’y sont pas. Un prix ou une remise envoyés sans leur montant dans la devise de l’abonnement sont relus chez Stripe (options de devise et coupons développés) ; si cette lecture échoue, l’événement est marqué en échec et retenté. Les tarifs enregistrés avant cette correction (montant en dollars pour un abonnement en FCFA) sont corrigés au prochain événement de l’abonnement ; « Rattraper depuis Stripe » relit ceux dont le tarif est inconnu.
- Les nouveaux abonnements et l’attrition reposent sur les dates de début et de fin connues du journal : un abonnement jamais vu par le webhook ni par le rattrapage n’y figure pas.
- Stripe ne garde les événements que 30 jours : une panne plus longue ne peut pas être rattrapée entièrement. Le rattrapage s’arrête à 5 000 événements par passage (relancer pour continuer).
- Le rattrapage complète le journal et les tarifs, **pas le statut des abonnements**. Ce statut a deux écrivains : le webhook, et la **réconciliation horaire** de `billing-watch` (ci-dessous), qui relit les abonnements encore « actifs », « en essai » ou « en retard » dont la période est finie depuis plus d’une heure, et les autres une fois par semaine. Après une panne, renvoyer aussi les événements d’abonnement depuis Stripe (Workbench › Webhooks › Renvoyer) remet tout à jour plus vite.
- Un abonnement dont ni le tarif ni aucun événement n’indique le mode (test ou live) apparaît dans les deux modes, comme « sans tarif connu ».
- Les remboursements sont comptés quand Stripe envoie `charge.refunded` ; la contestation d’un litige se fait dans le tableau de bord Stripe, pas dans Mentazia.
- L’alerte de webhook muet ne part que si un renouvellement est attendu : un webhook cassé sans aucun renouvellement prévu n’est vu que par le bandeau de la page (aucun événement depuis 3 jours).

## Configuration

Page `/admin/billing` de la console d’administration (menu « Paiements »), réservée aux administrateurs de l’instance.

### 1. Ce que fait la page

Elle rend la connexion à Stripe simple et vérifiable, sans jamais exposer de clé :

- **État de la connexion** (lecture seule) : compte Stripe (nom, pays, identifiant), mode **test** ou **live** affiché en bandeau sur toute la largeur (couleur, icône et texte), 4 derniers caractères de la clé, type de clé (restreinte ou à accès complet), paiements et versements activés, informations demandées par Stripe, état de Stripe Tax, version d’API utilisée par le serveur. La liste des permissions minimales d’une clé restreinte est affichée.
- **Webhook en un clic** : « Créer le webhook » (ou « Réparer ») crée ou corrige l’endpoint `https://app.<domaine>/api/auth/stripe/webhook` avec exactement les événements nécessaires, conserve son secret de signature chiffré, supprime les doublons **de cette instance seulement** : l’endpoint dont le secret est conservé, ceux à son adresse exacte et ceux marqués avec son origine (métadonnée `origin`). Les endpoints d’une autre instance qui partage le compte Stripe (préproduction, autre domaine) ne sont jamais modifiés ni supprimés ; la page les signale. La page signale un webhook absent, en double, désactivé, sans les bons événements, pointant vers une autre adresse, recevant tous les événements, ou créé pour une autre version d’API. Elle affiche le dernier événement reçu et le secret qui l’a vérifié. « Renouveler le secret » fait une rotation sans interruption.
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
3. la variable `STRIPE_WEBHOOK_SECRET`, en secours (endpoint créé à la main) : **seulement tant qu’aucun secret lisible n’est conservé pour ce mode**, ou pendant les 15 minutes qui suivent la première création par la page (le temps que l’ancien endpoint fait main soit remplacé). Ensuite elle est ignorée et la page demande de la retirer de l’environnement.

Sans aucun secret, ou si `STRIPE_SECRET_KEY` manque ou n’est pas une clé `sk_`/`rk_` (le mode est alors inconnu), toutes les livraisons sont refusées et la raison est écrite dans les journaux. Le corps d’une livraison est limité à 256 Ko, lu en flux (envoi par morceaux compris) avant tout traitement : au-delà, réponse 413.

Si `BETTER_AUTH_SECRET` change, le secret conservé ne se déchiffre plus : la page l’affiche en rouge, l’erreur est journalisée à chaque livraison, et `STRIPE_WEBHOOK_SECRET` redevient acceptée en secours. « Réparer le webhook » crée alors un nouvel endpoint et conserve son secret avec la nouvelle clé.

#### Pourquoi la page recrée parfois l’endpoint

Stripe ne renvoie le secret d’un endpoint qu’à sa création, son API ne permet pas de « rouler » un secret (seul le tableau de bord le peut) et la version d’API d’un endpoint ne se change pas. Donc, si Mentazia ne connaît pas le secret de l’endpoint en place (créé à la main), s’il est sur une autre version d’API, ou lors d’une rotation, la page crée un nouvel endpoint, enregistre son secret, puis supprime l’ancien. Pendant ce court instant, un événement peut arriver deux fois : il n’est journalisé qu’une fois et n’envoie qu’un e-mail. En revanche, **supprimer l’ancien endpoint annule les nouvelles tentatives que Stripe gardait pour lui** : si des livraisons échouaient juste avant, renvoyez ces événements depuis Stripe après la rotation (la fenêtre de confirmation le dit).

#### Synchronisation des prix

Même code que `deploy/mentazia.sh stripe-setup` (`packages/deployment/src/billing/catalog-sync.ts`) :

- produit ou prix manquant : créé ;
- devise manquante sur un prix : ajoutée au prix existant (les abonnés ne sont pas touchés) ;
- prix ou produit archivé avec les bons montants : réactivé ;
- montant différent (dans n’importe quelle devise), période ou devise principale différente : **nouveau prix** qui reprend la clé de recherche (`transfer_lookup_key`, qui selon la documentation Stripe retire atomiquement la clé de l’ancien prix pour la donner au nouveau). Les nouveaux clients paient le nouveau montant ; **les abonnés existants restent sur l’ancien prix** (un prix Stripe ne se modifie pas et un abonnement garde son prix tant qu’on ne change pas son article), et la page indique combien d’abonnements sont concernés.

**Les abonnés restés sur un ancien prix restent reconnus.** L’ancien prix n’a plus de clé de recherche ; or `@better-auth/stripe` (1.7) ne reconnaît une offre que par identifiant de prix ou par clé de recherche, et sans offre reconnue sur un abonnement à deux articles (offre + module), il n’écrit plus rien : un impayé ou une résiliation programmée n’aurait plus été enregistré (accès sans paiement), et le module aurait été lu à 0 puis ajouté une seconde fois (double facturation). Désormais :

1. chaque prix créé porte la métadonnée `elmo_price_key` (sa clé de catalogue), et un prix existant sans elle la reçoit avant toute création (étape « Marquer ») ;
2. avant la moindre écriture, la synchronisation enregistre par identifiant (table `billing_catalog_prices`) **tous** les prix des produits du catalogue, archivés ou sans clé compris (offre et période déduites du produit dédié et de l’intervalle) ; si cet enregistrement échoue, rien n’est fait chez Stripe ;
3. better-auth reçoit, après les offres courantes (utilisées au paiement), une entrée par prix enregistré, par identifiant ; le module complémentaire est reconnu par clé, métadonnée ou identifiant enregistré.

Pour faire passer des abonnés au nouveau montant, modifiez l’article existant de leur abonnement dans Stripe (remplacer le prix de l’article, avec ou sans prorata, ou via un échéancier à la fin de la période) : ne pas ajouter un second article, sinon les deux sont facturés. Mentazia ne le fait pas automatiquement.

Chaque appel d’écriture à Stripe porte une clé d’idempotence dérivée de l’étape et d’un **identifiant tiré au hasard à chaque ouverture de la fenêtre de confirmation** (ou à chaque lancement de `stripe-setup`) : une nouvelle tentative réseau du même clic ne crée rien deux fois, et un nouveau clic, même identique, n’est jamais servi depuis le cache de 24 h de Stripe (sinon, après la suppression d’un webhook, un nouveau clic aurait été annoncé « créé » sans rien créer). Si Stripe a changé entre l’aperçu et l’exécution, rien n’est fait et l’aperçu est recalculé.

#### Sécurité

- Administrateurs de l’instance seulement ; impossible en se faisant passer pour un autre utilisateur.
- Les clés `sk_`/`rk_` restent dans l’environnement : la page ne permet ni de les saisir ni de les afficher (seulement les 4 derniers caractères). Le secret du webhook n’est jamais renvoyé au navigateur ni journalisé ; les messages d’erreur sont expurgés de tout ce qui ressemble à une clé.
- **Mode live** : chaque action demande de taper `LIVE`, une connexion de moins de 10 minutes et le mot de passe du compte (vérifié par better-auth). Un administrateur qui se connecte uniquement avec Google n’a pas de mot de passe : pour lui, la connexion récente fait office de ré-authentification.
- Limite : 6 actions et 20 aperçus des prix (qui lisent jusqu’à 1 000 abonnements par prix remplacé) par administrateur et par tranche de 10 minutes. Une lecture de Stripe qui échoue pendant une synchronisation est inscrite au journal d’audit.
- Les deux pages relisent la session sans le cache du cookie : un rôle d’administrateur retiré compte immédiatement.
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
4. `STRIPE_WEBHOOK_SECRET` devient facultative, puis ignorée 15 minutes après la création du webhook par la page : retirez-la (la page le rappelle tant qu’elle est définie).
5. `sudo ./deploy/mentazia.sh stripe-setup` fait la même synchronisation en ligne de commande : il affiche d’abord les étapes, puis, **en mode live, demande de taper `LIVE`** (ou `--yes` sans terminal) ; `--dry-run` n’affiche que l’aperçu. Chaque exécution qui change quelque chose est inscrite au journal d’audit (`cli:<utilisateur>`).

Variables : `STRIPE_SECRET_KEY` (obligatoire en cloud ; une valeur qui n’est pas une clé `sk_`/`rk_` fait refuser toutes les livraisons du webhook au lieu de les vérifier en mode test), `STRIPE_WEBHOOK_SECRET` (facultative, secours tant qu’aucun secret n’est conservé), `APP_URL` (adresse HTTPS publique, sert à construire l’adresse du webhook et l’origine qui marque ses endpoints), `BETTER_AUTH_SECRET` (chiffre le secret stocké : la changer oblige à réparer le webhook, ce que la page signale).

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
- Pendant la seconde où deux endpoints coexistent (création puis suppression de l’ancien), un événement peut arriver deux fois : le journal des paiements et les e-mails d’impayé l’ignorent grâce à son identifiant ; better-auth réécrit le même état, sans effet.
- La synchronisation ne déplace jamais les abonnés existants vers un nouveau prix.
- Un prix créé à la main dans Stripe pour une offre, sans métadonnée `elmo_price_key` ni produit du catalogue, n’est pas reconnu : passez toujours par la synchronisation.
- Les endpoints créés avant l’ajout de la métadonnée `origin` ne sont reconnus comme « de cette instance » que par leur adresse exacte ou leur secret conservé.
