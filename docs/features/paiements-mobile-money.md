# Paiements mobile money (Flutterwave, CinetPay)

## 1. Étude préalable (décembre 2026)

Stripe ne collecte pas le mobile money ouest-africain. Deux agrégateurs couvrent l'Afrique francophone en XOF/XAF avec une API documentée : **Flutterwave** et **CinetPay**. PayDunya a été regardé et écarté pour l'instant (voir plus bas).

| | Flutterwave (API v3) | CinetPay (API checkout v2) |
|---|---|---|
| Pays et portefeuilles XOF/XAF documentés | CI : Orange, MTN, Moov, Wave · SN : Orange, Wave · BF : Orange, MobiCash · CM (XAF) : MTN, Orange ([doc](https://developer.flutterwave.com/docs/francophone)) | Devises XOF, XAF, CDF, GNF, USD ([doc](https://docs.cinetpay.com/api/1.0-fr/checkout/initialisation)) ; la doc publique ne liste pas les pays : la page de paiement affiche ceux de la devise ([doc](https://docs.cinetpay.com/api/1.0-en/checkout/univers)). Annuaire tiers : BF, BJ, CI, CM, ML, NE, SN, TG ([paymentproviders.io](https://paymentproviders.io/providers/cinetpay.md), non revendiqué par CinetPay) |
| Paiement récurrent | **Non** pour le mobile money : les « payment plans » sont réservés à la carte ([doc](https://developer.flutterwave.com/docs/recurring-payments/payment-plans)) | **Non** : aucune API d'abonnement ou de débit répété dans la doc checkout |
| Parcours | Page hébergée « Flutterwave Standard » (`POST /v3/payments` → `data.link`), limitée au mobile money francophone par `payment_options: mobilemoneyfranco` ([doc](https://developer.flutterwave.com/docs/flutterwave-standard-1)) ; à noter : le flux push d'Orange Money Sénégal a été remplacé par un QR code depuis le 5 déc. 2025, géré par la page hébergée | Lien de paiement (`POST /v2/payment` → `payment_url`), `channels: MOBILE_MONEY`, montant entier multiple de 5 |
| Vérification serveur | `GET /v3/transactions/verify_by_reference?tx_ref=…` ; comparer statut `successful`, `tx_ref`, devise et montant ≥ attendu ([doc](https://developer.flutterwave.com/v3.0/docs/transaction-verification)) | `POST /v2/payment/check` (`apikey`, `site_id`, `transaction_id`) ; `code "00"` + `status "ACCEPTED"` = payé ; `WAITING_*` = ne pas conclure ([doc](https://docs.cinetpay.com/api/1.0-fr/checkout/verification), [codes](https://docs.cinetpay.com/api/1.0-en/checkout/tableau)) |
| Signature des webhooks | En-tête `verif-hash` égal au « secret hash » choisi dans le tableau de bord (secret statique, pas de HMAC du corps) ; relances 3 fois à 30 min si activées ; la doc demande de revérifier par l'API ([doc](https://developer.flutterwave.com/docs/webhooks)) | En-tête `x-token` = HMAC-SHA256 (clé secrète) de 16 champs concaténés ([doc](https://docs.cinetpay.com/api/1.0-fr/checkout/hmac)) ; la notification ne porte pas le statut réel : appeler `/payment/check` ; l'URL doit répondre 200 en GET et POST ([doc](https://docs.cinetpay.com/api/1.0-fr/checkout/notification)) |
| Remboursements | API `POST /v3/transactions/{id}/refund`, mobile money accepté, 3 à 5 jours vers le portefeuille, déduit du solde ([doc](https://developer.flutterwave.com/v3.0/docs/refunds)) | Aucune API de remboursement dans la doc checkout : remboursement depuis le back-office / support |
| Frais publiés | Collecte mobile money : 2 % (SN, CM), 2,5 % (CI), hors TVA ; par défaut le client paie les frais, réglable ([SN](https://flutterwave.com/sn/pricing), [CI](https://flutterwave.com/ci/pricing), [CM](https://flutterwave.com/cm/pricing)) | Pas de grille accessible (site injoignable par nos outils) ; sources secondaires : ~3 % + 50 FCFA (indicatif 2026, [kolonell](https://kolonell.com/fr/blog/cinetpay-integration-tarifs-commissions-cote-ivoire-2026)) ou 3,5 % ([paymentproviders.io](https://paymentproviders.io/providers/cinetpay.md)). À confirmer dans le contrat |
| Bac à sable | Clés de test `FLWSECK_TEST-…` ; en mode test les paiements se confirment seuls après quelques secondes ([doc](https://developer.flutterwave.com/docs/direct-charge/francophone-mobile-money)) | Pas de sandbox documenté : tester avec un vrai petit montant (100 FCFA), puis rembourser depuis le back-office |
| Ouverture de compte pour une LLC américaine | La doc ne dit rien des conditions. Un développeur rapporte que Flutterwave « n'onboarde que les grandes entreprises (> 5 M$ de volume annuel) » au Sénégal et l'a mis en liste d'attente ([dev.to, témoignage non officiel](https://dev.to/sahidhusen_mukdiwala_57f3/flutterwave-production-mode-criteria-in-senegal-4m68)). Flutterwave détient une licence d'établissement de paiement BCEAO au Sénégal ([Nairametrics, juil. 2025](https://nairametrics.com/2025/07/10/flutterwave-secures-full-license-to-empower-businesses-in-senegal/)). **À faire confirmer par leur équipe commerciale avant de compter dessus.** | La doc exige seulement un compte marchand ([doc](https://docs.cinetpay.com/api/1.0-en/introduction/prerequis)) ; l'éligibilité d'une société hors UEMOA/CEMAC n'est **pas documentée publiquement**. Le KYC d'un agrégateur agréé BCEAO demande en pratique les statuts, un registre de commerce et un compte de règlement : **une société ou un établissement local peut être exigé ; à confirmer par écrit avec CinetPay** |

**Risque de contrepartie (CinetPay).** En septembre 2025, CinetPay a subi une fraude informatique (CI, TG, BF) et a accusé des retards de reversement aux marchands ; plus d'un million de dollars étaient dus à des partenaires début 2026 ([TechCabal, fév. 2026](https://techcabal.com/2026/02/01/cinetpay-cyberattack/)). Son PDG dit en mars 2026 que « la grande majorité des partenaires impactés a déjà été remboursée » et que CinetPay est agréé BCEAO ([Financial Afrik, mars 2026](https://www.financialafrik.com/2026/03/25/entretien-exclusif-avec-daniel-dindji-directeur-general-de-cinetpay/)). Si CinetPay est retenu : reversements fréquents, solde faible, suivi du rapprochement.

**PayDunya** (SN, CI, BJ, TG, ML, BF) : bac à sable réel (`sandbox-api`), mais la notification IPN se vérifie avec « le hash SHA-512 de votre MasterKey », un secret statique identique pour toutes les notifications, et aucune API de remboursement n'est documentée ([doc](https://developers.paydunya.com/doc/FR/http_json)). Ajout possible plus tard derrière la même interface.

**Recommandation.** Ouvrir les deux comptes en parallèle (les conditions d'éligibilité sont la vraie inconnue), commencer par celui qui accepte Optimium Nexus, LLC. Flutterwave a la meilleure API (bac à sable, remboursement, vérification par référence) ; CinetPay couvre plus de pays XOF.

## 2. Ce que fait la fonctionnalité pour un client

Un administrateur d'organisation peut payer son offre Mentazia **d'avance, pour 1, 3, 6 ou 12 mois**, en francs CFA, avec Orange Money, Wave, MTN MoMo ou Moov selon son pays. Il choisit son pays, l'offre et la durée, voit le montant exact en FCFA et la date de fin, puis passe sur la page sécurisée du prestataire où il choisit son portefeuille et valide sur son téléphone. De retour sur Mentazia, une page attend la confirmation du prestataire (en général moins d'une minute) ; l'offre s'active alors et un reçu part par e-mail. 7 jours puis 1 jour avant la fin, un e-mail rappelle de renouveler (lien direct). Sans renouvellement, le suivi continue **3 jours** (délai de grâce), puis l'organisation **repasse à l'offre gratuite** ; ses données restent consultables.

Accès : page `/mobile-money?org=…`, liens depuis **Réglages › Facturation** et depuis le choix d'offre (`/choose-plan`) quand un prestataire est actif.

### Prix (tirés de `plans.ts`/`currency.ts`, unités entières)

1, 3 ou 6 mois = prix mensuel FCFA × mois ; 12 mois = prix annuel (10 mois, comme par carte). Exemple Pro : 149 000 / 447 000 / 894 000 / 1 490 000 FCFA. XOF et XAF ont les mêmes montants.

### Règles « un seul moyen de paiement à la fois »

- Abonnement carte **actif qui se renouvelle** (ou impayé) : le mobile money est refusé ; le client doit d'abord programmer la résiliation dans le portail Stripe.
- Abonnement carte **programmé pour s'arrêter** : le mobile money est accepté et la période prépayée **commence à la fin** de la période carte (jamais de chevauchement).
- **Période prépayée en cours** : le passage en carte (Stripe Checkout) est refusé côté serveur (`authorizeReference` du plugin Stripe) et la grille de changement d'offre est masquée. Pendant les 3 jours de grâce, la carte peut reprendre.
- Si malgré tout les deux coexistent (paiement confirmé tardivement), **l'abonnement carte l'emporte** dans les droits, l'événement `stripe_conflict` est journalisé, et l'admin peut rembourser depuis la console. Un abonnement carte en pause pour impayé cède la place à une période prépayée en cours.
- Renouveler la même offre ajoute les mois à la fin de la période ; changer d'offre démarre maintenant et convertit les jours restants au prorata des prix mensuels (rien de payé n'est perdu).
- Un contrat sur mesure (`planOverride: custom`) ne passe pas par ce parcours.

### Comment l'offre est reconnue partout

`resolveEntitlements` (`packages/config/src/entitlements.ts`) reçoit la période prépayée (`prepaid`) en plus de l'abonnement Stripe ; `getOrgBillingStates` (`packages/lib/src/entitlements/service.ts`) la charge depuis `prepaid_plans`. Tout ce qui lit les droits (paywall, quotas, worker, API v1, MCP) voit donc une période prépayée comme un abonnement `active`, puis `grace`, puis l'offre gratuite. Le chemin Stripe est inchangé (tests existants verts).

## 3. Sécurité et fiabilité

- **Jamais d'activation sur la redirection** : l'URL de retour (`/api/mobile-money/return/$payment`, GET et POST) ne fait que rediriger vers la page qui interroge le serveur, qui interroge le prestataire.
- **Webhook** `/api/mobile-money/webhook/$provider/$token` : jeton aléatoire par prestataire (rotatif depuis la console), corps limité à 64 Kio, limite de débit par expéditeur (plus stricte après une signature invalide), signature vérifiée à temps constant (`verif-hash` Flutterwave, HMAC `x-token` CinetPay + `site_id`), **rejeu ignoré** (empreinte SHA-256 du corps brut gardée 90 jours), puis **vérification serveur** auprès du prestataire. Flutterwave et CinetPay ne signent pas d'horodatage : la fenêtre de temps est remplacée par la vérification API systématique et l'empreinte anti-rejeu.
- **Montant, devise, référence** comparés à l'attendu ; un écart met le paiement « À vérifier » (`review`) sans activer.
- **Idempotence** : passage `pending → succeeded` par une seule mise à jour conditionnelle dans une transaction qui verrouille la ligne `prepaid_plans` ; webhooks, page de retour, worker et console peuvent courir en même temps (test : 4 confirmations simultanées → 1 activation). Remboursement protégé par un passage `succeeded → refund_pending`.
- **Rapprochement** : tâche worker `mobile-money` toutes les 10 min (paiements en attente redemandés après 5 min, expirés après 48 h, reçus et rappels non envoyés repris).
- **Journal** `mobile_money_events` : webhooks, vérifications, activations, écarts, actions de console (qui, quoi, avant/après), sans secret ni numéro complet.
- **Téléphone** : Mentazia ne le demande pas (saisi chez le prestataire) ; s'il revient dans la réponse de vérification, seul « •••• 78 » est gardé.
- **Clés** : saisies dans la console, chiffrées par secret-box (`BETTER_AUTH_SECRET`), jamais renvoyées (seul un indice masqué), jamais journalisées. Changer les clés ou le mode désactive le prestataire jusqu'à un nouveau « Tester la connexion » réussi.
- **Console** : administrateur d'instance uniquement, confirmation tapée (identifiant du prestataire ou référence du paiement, précédée de `LIVE ` en mode live), vérifiée côté serveur.

## 4. Pour l'opérateur

Aucune nouvelle variable d'environnement. Pré-requis existants : `BETTER_AUTH_SECRET` (chiffrement des clés ; le changer oblige à ressaisir les clés), `APP_URL` (adresses de retour et de webhook), `RESEND_API_KEY`/`RESEND_FROM_EMAIL` (reçus et rappels), `DEPLOYMENT_MODE=cloud` (facturation).

1. **Migration** `packages/lib/src/db/migrations/0050_mobile_money.sql` (5 tables : `mobile_money_providers`, `mobile_money_payments`, `prepaid_plans`, `mobile_money_webhook_receipts`, `mobile_money_events`) — à renuméroter par l'intégrateur.
2. **Ouvrir les comptes** Flutterwave et/ou CinetPay au nom d'Optimium Nexus, LLC ; demander par écrit l'éligibilité d'une société américaine, les pays/portefeuilles ouverts, les frais et le délai de reversement.
3. **Flutterwave** : dans le tableau de bord, activer « Preferred payment methods » avec le mobile money francophone (sinon `payment_options` est ignoré), choisir un « secret hash » long et aléatoire, l'activer dans Paramètres › Webhooks avec l'adresse affichée par la console, et cocher les relances.
4. **CinetPay** : récupérer `apikey`, `site_id` et la clé secrète (menu Intégrations). L'adresse de notification est envoyée automatiquement avec chaque paiement.
5. **Console** `/admin/billing/mobile-money` : saisir les clés, cocher les pays réellement ouverts sur le compte, **Tester la connexion**, puis **Activer**.
6. **Tests sandbox** :
   - Flutterwave : clés `FLWSECK_TEST-…` → « Paiement d'essai » (100 FCFA, sans offre) dans la console, puis un vrai parcours client sur une organisation de test ; les paiements de test se confirment seuls. Vérifier : statut « Payé », reçu reçu, journal `webhook_received` → `verified` → `activated`, essai de remboursement.
   - CinetPay : pas de sandbox ; faire un « Paiement d'essai » réel de 100 FCFA, vérifier la notification et la confirmation, puis rembourser depuis le back-office et « Enregistrer un remboursement » dans la console.
   - Pour passer en live : nouvelles clés live (Flutterwave : le mode suit la clé ; CinetPay : cocher « Live »), nouveau test de connexion, activation confirmée par `LIVE <prestataire>`.
7. **Worker** : la file `mobile-money` est créée et planifiée au démarrage (`*/10 * * * *`).

## 5. Texte marketing

- FR : « Payez Mentazia par Orange Money, Wave, MTN MoMo ou Moov, en francs CFA, pour 1, 3, 6 ou 12 mois. Sans carte bancaire, sans prélèvement automatique : vous renouvelez quand vous voulez. »
- EN : "Pay for Mentazia with Orange Money, Wave, MTN MoMo or Moov, in CFA francs, for 1, 3, 6 or 12 months. No card, no automatic debit: you renew when you choose."

**Site public.** Le texte actuel (« virement ou mobile money sur demande », `pricing-faq.ts`, `pages-main.tsx`, `country-pages.tsx`, `mentazia.ts`, `competitors.ts`) reste exact tant qu'aucun prestataire n'est actif, et il n'a pas été modifié ici (site vitrine hors périmètre). Une fois un prestataire actif, remplacer par : « carte bancaire via Stripe ; mobile money (Orange Money, Wave, MTN MoMo, Moov) via <prestataire> dans les pays couverts ; virement sur demande ». Pour le piloter par la configuration, le serveur expose `coveredCountries()` (`@workspace/lib/mobile-money`) et `hasMobileMoney()` (`apps/web/src/server/mobile-money-core.ts`).

## 6. Limites honnêtes

- Aucun appel réel n'a été possible ici : les deux intégrations suivent la documentation officielle et sont testées avec de faux `fetch` reproduisant les réponses documentées. Le premier paiement d'essai réel est indispensable.
- Les pays et portefeuilles CinetPay par pays ne sont pas publiés dans sa doc : la liste proposée est indicative, l'admin ne coche que ce que son contrat ouvre.
- Le webhook Flutterwave v3 n'est authentifié que par un secret statique (`verif-hash`) : il ne sert que de déclencheur ; seule la vérification par l'API compte.
- Si un remboursement Flutterwave expire côté réseau mais a réussi chez eux, la console remet le paiement « Payé » ; vérifier dans le tableau de bord avant de réessayer (Flutterwave refuse un remboursement supérieur au montant restant).
- Pas de facture fiscale au sens d'un pays donné : le reçu e-mail indique l'éditeur (Optimium Nexus, LLC), le montant, la période et la référence.
- Les options payantes (associations premium supplémentaires) ne sont pas vendues en prépayé.
- Le rappel J-7 n'est pas envoyé si la période achetée dure moins de 7 jours restants au moment de l'achat (le J-1 l'est).
