# Portefeuille agence, prospection, Looker Studio, webhooks et accès client

## 1. Ce que ça fait, pour un client

### Portefeuille (Agence › Portefeuille)

Une seule page pour toutes les marques clientes de l’organisation, les plus à risque en premier :

- **visibilité des 7 derniers jours** et son écart (en points) avec les 7 jours précédents, plus une petite courbe jour par jour sur 28 jours (échelle fixe 0–100 %, les marques se comparent d’une ligne à l’autre) ;
- **part de voix** face aux concurrents suivis (même définition que le tableau de bord) ;
- **alertes ouvertes** : erreurs d’exactitude « nouvelles » ou « en correction », alertes robots non résolues, alertes du labo envoyées cette semaine ;
- **avancement du Kit GEO** (éléments faits sur éléments retenus) ;
- **dernière réponse IA** reçue et dernière action de l’équipe (application d’un élément, case cochée du kit) ;
- **santé des connexions** que la marque a mises en place : GA4, collecteur robots, WordPress, Search Console, Bing (fonctionne, en erreur, rien reçu depuis 7 jours, en attente).

Un **score de risque** simple additionne des signaux : plus de réponse IA depuis 3 jours (marque active), visibilité en baisse de 5 ou 10 points, erreurs d’exactitude, alertes robots ou labo, connexion en erreur. « À risque » à partir de 4, « À surveiller » à partir de 2. C’est une aide au tri, pas une prévision ; la page le dit. Recherche par nom ou site, filtre par santé, tri par risque, nom, visibilité, plus forte baisse ou activité.

La page lit des agrégats (les tables de cumul et les tables d’alertes) en une dizaine de requêtes groupées, quel que soit le nombre de marques.

### Prospects (Agence › Prospects)

Avant de signer un client, l’agence lance un **audit de prospection** : nom, site, pays des réponses, concurrents (facultatif) et questions (facultatif). L’analyse :

1. reprend l’analyse d’accueil existante pour proposer 10 questions et 5 concurrents si l’agence n’en donne pas ;
2. pose chaque question **une seule fois** à 4 moteurs au plus, ceux de l’offre, dans le pays choisi ;
3. juge chaque réponse avec le même juge de mentions que les marques suivies ;
4. calcule visibilité, part de voix, détail par moteur, détail par question et sources citées.

L’audit **n’utilise aucune marque** de l’offre et ne consomme pas de questions suivies. Il a son propre quota mensuel : Pro 3, Business 10, Agency 30, offre sur mesure 30 (hors cloud : 100, simple garde-fou). Un audit en échec est rendu (y compris un audit qui n’a pas pu être mis en file, ou resté bloqué : passé une heure sans démarrer, ou une heure et quart en cours, il est marqué en échec par le worker toutes les 5 minutes). Un audit **supprimé reste décompté** du mois : la suppression efface ses réponses et son lien de partage, pas l’usage. Le quota est vérifié sous verrou : deux clics simultanés ne dépassent pas la limite. Sur une installation qui ne permet pas d’ajouter des marques (marque blanche, démo), les audits de prospection et leur conversion sont désactivés.

L’agence peut **partager un rapport** : une page publique en lecture seule `/pitch/<jeton>`, à ses couleurs (logo, couleur, contact de la marque blanche, si l’offre l’inclut), sans le texte des réponses, avec un lien qui expire (7, 30 ou 90 jours) et peut être désactivé. Créer un nouveau lien désactive l’ancien ; le nombre d’ouvertures est affiché.

**Convertir en client** crée une marque suivie (elle compte dans l’offre, et la limite de marques s’applique) avec les questions, les concurrents et le pays de l’audit, puis **recopie les réponses de l’audit dans l’historique de la marque**, à leur date : la première courbe du client commence au jour du pitch. Un seul clic l’emporte : l’audit est réservé (« Création de la marque ») avant que la marque soit créée, et une conversion qui échoue en cours de route retire la marque créée et rend l’audit convertible. Les réponses recopiées passent par le traitement habituel (extraction, mentions, citations, cumuls).

### Looker Studio (Paramètres › Looker Studio)

Un connecteur Looker Studio (Apps Script, `integrations/looker-studio/`) lit l’API v1 avec une clé d’API de l’organisation (droit « read », limitable à certaines marques). Configuration : une marque ou toutes, détail par modèle IA ou tous modèles confondus. Champs : ID et nom de la marque, date (jour UTC), modèle IA, réponses, mentions, visibilité, part de voix, sentiment (0 à 1), citations. Les valeurs de chaque ligne suivent l’ordre des champs du schéma renvoyé à Looker Studio. Les ratios sont journaliers ; pour une période, un champ calculé `SUM(Mentions)/SUM(Réponses)` donne la visibilité exacte (la page l’explique).

Nouveau point d’API : `GET /api/v1/brands/{brandId}/timeseries?start&end[&model][&split=model|none][&page&limit]`, authentifié et limité comme les autres routes v1, paginé (1 000 lignes par page par défaut), deux ans au plus par requête, documenté dans la référence (`/api/v1/docs`, `packages/api-spec/src/openapi.json`).

### Webhooks, Zapier et Make (Paramètres › Webhooks)

Par organisation, jusqu’à 10 adresses https, chacune abonnée à des événements et, au choix, à toutes les marques ou à certaines :

| Événement | Quand |
|---|---|
| `alert.created` | nouvelle erreur d’exactitude, nouvelle alerte robots, alerte du labo envoyée (`data.source` : `accuracy`, `robots`, `lab`) |
| `report.ready` | le rapport client programmé est parti (un événement par marque et par jour) |
| `visibility.dropped` | visibilité de la semaine en baisse d’au moins 10 points sur la précédente (au plus une fois par semaine ISO et par marque) |
| `prompt.won` / `prompt.lost` | sur une question suivie, la marque redevient citée / n’est plus citée sur 7 jours glissants (changement d’état seulement) |
| `kit.applied` | un élément du Kit GEO a été appliqué avec succès (WordPress, fichier hébergé, manuel) |

Chaque envoi est un POST JSON `{ id, type, createdAt, organizationId, brand: { id, name } | null, data }`, signé comme le webhook robots : `X-Mentazia-Signature: t=<secondes>,v1=<HMAC-SHA256 hex de "t.corps">`, plus `X-Mentazia-Event` et `X-Mentazia-Delivery`. La clé de signature (`whsec_…`) n’est montrée qu’à la création ou au renouvellement. L’envoi passe par une connexion épinglée sur une adresse publique vérifiée, sans suivre les redirections. Un échec est réessayé après 1 min, 5 min, 30 min, 2 h, 6 h puis 12 h. Dans un même passage, dès qu’une adresse échoue, ses autres envois attendent le passage suivant : une rafale d’événements pendant une courte panne compte pour un seul échec. L’adresse n’est désactivée qu’après 20 passages en échec de suite **et** aucun succès depuis 24 h (les envois en attente sont alors marqués en échec) ; l’agence la réactive d’un clic. Chaque livraison est réservée par un seul passage à la fois (verrou de ligne et bail plus long qu’un lot entier), donc jamais envoyée deux fois par deux passages simultanés. Journal des 100 dernières livraisons, bouton « Envoyer un test » (événement `ping`, sans effet sur le compteur d’échecs), bouton « Renvoyer » sur une livraison en échec.

La page explique le branchement :

- **Zapier** : déclencheur « Webhooks by Zapier », événement « Catch Hook » ; coller l’adresse `https://hooks.zapier.com/hooks/catch/…`, cliquer « Envoyer un test » puis « Test trigger » ; filtrer sur `type` au besoin.
- **Make** : module « Webhooks » › « Custom webhook » ; coller l’adresse `https://hook.<zone>.make.com/…`, « Envoyer un test » pour que Make apprenne la structure ; un routeur sur `type`.

### Accès client et sièges

Nouveau rôle **« Client (lecture seule) »** dans Paramètres › Équipe : l’administrateur invite une adresse e-mail et coche les marques qu’elle verra (modifiable ensuite, bouton « Marques »). Un client :

- ne voit que ses marques (liste des organisations, barre latérale, Portefeuille limité à ses marques) ;
- peut tout lire sur ces marques, rien modifier : chaque fonction serveur qui modifie une marque appelle une garde d’écriture explicite (`requireBrandWrite`, ou `requireBrandAdmin` qui refuse aussi les clients), qui refuse le rôle client quelle que soit la méthode HTTP ; la méthode reste une seconde barrière (TanStack Start répond 405 à un appel GET d’une fonction déclarée POST) ;
- ne voit pas l’équipe de l’agence : les points d’accès better-auth de l’organisation (membres, invitations, organisation complète, membre actif, changement d’organisation active) lui répondent 403 ; il garde la liste de ses organisations, ses propres invitations et la possibilité de partir ;
- n’accède à aucune page d’organisation (réglages, équipe, facturation, clés d’API, prospects, webhooks), ni au serveur MCP, ni au résumé hebdomadaire par e-mail (qui couvre toute l’organisation), ni aux missions d’accompagnement en écriture ;
- n’est jamais envoyé vers une page d’abonnement.

Sièges : toutes les offres annoncent des utilisateurs illimités ; le plafond technique de better-auth (100) est relevé à 5 000 membres et 500 invitations en attente par organisation.

## 2. Pour l’opérateur

- **Migration** : `packages/lib/src/db/migrations/0047_portfolio_agencies.sql` (tables `member_brand_scopes`, `invitation_brand_scopes`, `prospect_audits`, `prospect_runs`, `webhook_endpoints`, `webhook_events`, `webhook_deliveries`, `webhook_cursors`, `webhook_prompt_states` ; toutes avec RLS, suppression en cascade vers `brands` / `organization`).
- **Worker** : deux files nouvelles, `prospect-audit` (un audit par tâche, sans nouvel essai : un échec rend le quota) et `portfolio-webhooks` (toutes les 5 minutes : libère les audits de prospection bloqués, relève les événements des organisations qui ont un webhook actif, puis envoie ce qui est dû, 25 livraisons au plus par passage). Rien à configurer.
- **Migration** (correctifs) : `prospect_audits.deleted_at` (suppression logique des audits), dans une migration à part (`*_prospect_soft_delete.sql`).
- **Variable facultative** : `LOOKER_STUDIO_CONNECTOR_ID`, l’ID de déploiement du connecteur publié ; la page Looker Studio renvoie alors directement vers `https://lookerstudio.google.com/datasources/create?connectorId=…`. Sans elle, la page explique la démarche sans lien direct.
- **Publier le connecteur** : créer un projet Apps Script, y copier `integrations/looker-studio/Code.gs` et `appsscript.json` (afficher le manifeste dans les paramètres du projet), « Déployer › Nouveau déploiement » de type module complémentaire Looker Studio, puis copier l’ID de déploiement dans `LOOKER_STUDIO_CONNECTOR_ID`. Pour l’ouvrir à tous, suivre la procédure Google des connecteurs partenaires (pages légales et logo 40×40 requis ; le manifeste pointe vers l’icône 96 px de l’application, à remplacer par une vraie 40×40). Une instance auto-hébergée ou en marque blanche règle la propriété de script `MENTAZIA_API_URL` et l’ajoute à `urlFetchWhitelist`.
- **Robots** : ajouter `Disallow: /pitch/` au robots.txt de l’application (`apps/web/src/marketing/feeds.ts`, non modifié ici). La page porte déjà `noindex, nofollow` et `referrer: no-referrer`.
- **Sécurité** : jetons de rapport `mzp_` + 32 octets aléatoires, seule l’empreinte SHA-256 est stockée, comparée en temps constant ; 60 ouvertures par minute et par lien (mémoire d’un processus). Adresses de webhook : https sur le port 443, résolution vérifiée publique à l’enregistrement puis à chaque envoi, connexion épinglée, réponse lue sur 4 Ko au plus, délai 10 s. Les identifiants (marques, webhooks, audits, livraisons) sont toujours filtrés par organisation : un identifiant d’une autre organisation se lit comme inexistant.

## 3. Texte marketing

**FR** — Pilotez tous vos clients depuis un seul écran. Le Portefeuille Mentazia classe vos marques par risque : visibilité IA et tendance, part de voix, alertes, avancement du Kit GEO, connexions. Gagnez de nouveaux clients avec un audit de prospection à vos couleurs, puis convertissez-le en marque suivie sans perdre l’historique. Branchez vos chiffres dans Looker Studio, vos alertes dans Zapier ou Make, et ouvrez à chaque client un accès en lecture seule à sa seule marque. Utilisateurs illimités.

**EN** — Run every client from one screen. The Mentazia Portfolio ranks your brands by risk: AI visibility and trend, share of voice, alerts, GEO Kit progress, connections. Win new clients with a pitch audit in your colors, then convert it into a tracked brand without losing its history. Plug your figures into Looker Studio, your alerts into Zapier or Make, and give each client read-only access to their own brand. Unlimited users.

## 4. Limites honnêtes

- **Audit de prospection** : une seule lecture par question et par moteur ; les réponses des IA varient d’un jour à l’autre, la page publique le dit. Le coût des appels n’est pas inscrit dans `usage_events` (cette table exige une marque). Les audits restent tous visibles pour l’équipe ; seuls les administrateurs les suppriment.
- **Conversion** : les réponses recopiées sont rejugées par le traitement habituel (quelques appels au juge). Une question modifiée entre-temps n’est pas recopiée. Si la mise en file échoue, le balayage du worker traite les réponses plus tard.
- **Rôle client** : la lecture seule repose sur la garde d’écriture appelée par chaque fonction serveur de modification (un test d’intégration appelle toutes les fonctions POST en tant que client) ; une nouvelle fonction doit l’appeler aussi. Quelques lectures déclarées en POST (ex. vérification d’un élément appliqué, statut d’une analyse en cours) sont refusées à un client ; dans les pages de marque, un bandeau annonce l’accès en lecture seule, la section Paramètres de la marque disparaît du menu (ses adresses ramènent à la vue d’ensemble), et les actions principales (Kit GEO, Laboratoire, Contenus) sont désactivées ; un autre bouton de modification resté visible reçoit le refus du serveur, traduit (« Votre accès est en lecture seule : demandez à votre agence de faire cette modification. »). Le client ne peut pas utiliser le serveur MCP (son accès porte sur quelques marques, que le jeton MCP ne sait pas exprimer) et ne reçoit pas le résumé hebdomadaire. Le rôle se donne à l’invitation ; changer le rôle d’un membre existant en « client » n’est pas proposé (il faut le retirer puis l’inviter). Si le rôle d’un client change malgré tout (API better-auth), sa liste de marques est effacée : redevenu client, il ne voit rien tant qu’on ne lui en redonne pas.
- **Portefeuille** : les chiffres viennent des cumuls (rafraîchis par le worker) ; « dernière action de l’équipe » ne couvre que les applications du kit et les éléments du kit cochés, pas toute modification. Le score de risque est une heuristique.
- **Webhooks** : relevé toutes les 5 minutes, pas en temps réel ; chaque relevé relit les 10 dernières minutes du précédent (horloge de la base) pour attraper une ligne enregistrée en retard. Les événements quotidiens (chute de visibilité, questions gagnées/perdues) sont calculés une fois par jour UTC ; le premier relevé d’une question sert de référence et ne déclenche rien. Un événement peut arriver deux fois en cas de coupure au mauvais moment : dédoublonner sur `id`. Les limites de débit sont en mémoire d’un processus.
- **Looker Studio** : le connecteur n’a pas pu être exécuté chez Google depuis le bac à sable ; il est testé en l’exécutant dans un environnement simulé (DataStudioApp, UrlFetchApp, PropertiesService) contre des réponses validées par le schéma de l’API. Les ratios journaliers agrégés en moyenne par Looker Studio ne sont pas pondérés par le nombre de réponses (d’où le conseil du champ calculé).
