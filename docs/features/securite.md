# Sécurité : second facteur, clés d’API, journal d’audit, rotation des secrets

Corrections applicatives de l’audit OWASP Top 10:2025 du 14 décembre 2026 (A07-001, A01-001, A07-002, A10-001, A09-001, A07-003, A04-001 et les constats faibles côté code). La partie exploitation (rôles PostgreSQL, `.dockerignore`, scripts `deploy/`, épinglage) est traitée à part.

## 1. Ce que ça change pour un client

- **Vérification en deux étapes** (application d’authentification : Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden…) disponible pour tout le monde depuis le menu du compte › « Sécurité du compte » (`/auth/security`), avec 10 codes de secours. Elle est demandée à la connexion par e-mail et mot de passe, pas à la connexion par Google (c’est alors le compte Google qui protège l’accès), sauf aux administrateurs de l’instance pour la console. Dans tous les cas, modifier le second facteur (nouveaux codes de secours, désactivation, nouvel enrôlement) exige d’abord un code dans la session en cours : la page le demande à une session ouverte par Google ou par un appareil « de confiance ».
- **Clés d’API** : chaque clé indique qui l’a créée et expire au plus tard un an après sa création (30, 90, 180 ou 365 jours au choix). Une clé cesse de fonctionner dès que son auteur quitte l’organisation, n’en est plus administrateur ou est suspendu. Un e-mail prévient 14 jours avant l’expiration.
- **Connexions MCP (Claude, ChatGPT…)** : l’écran d’autorisation demande séparément le droit de modifier ; sans la case « Autoriser aussi les modifications », le client MCP ne peut que lire. **Les connexions existantes passent en lecture seule à la mise à jour**, sans message d’erreur : leurs outils d’écriture disparaissent (jetons émis sans `api:write`, et clients enregistrés sans cette portée, qu’un nouveau consentement ne peut pas leur ajouter). Pour rétablir l’écriture, retirer le serveur du client MCP (par exemple `claude mcp remove <nom>`), l’ajouter de nouveau, puis cocher la case en se connectant ; le retrait force un nouvel enregistrement du client. La page Paramètres › MCP de l’organisation l’explique aussi. À annoncer aux clients avant la mise à jour.
- **Mot de passe** : une réinitialisation déconnecte toutes les sessions (et les connexions MCP) ; un changement déconnecte toutes les autres sessions.
- **Offre gratuite et nouvelle organisation** : réservées à une adresse e-mail vérifiée.

## 2. Pour l’opérateur

### Variables d’environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `ADMIN_TWO_FACTOR` | `required` (sauf marque blanche) | `off` désactive l’obligation pour les administrateurs de l’instance (déconseillé). En marque blanche, le fournisseur d’identité (Auth0) porte le second facteur ; `required` l’impose aussi dans l’application. |
| `BETTER_AUTH_SECRET_PREVIOUS` | vide | Anciens secrets, séparés par des virgules, du plus récent au plus ancien, pendant une rotation. |
| `SECURITY_EVENTS_RETENTION_DAYS` | `365` (minimum 30) | Durée de conservation du journal de sécurité. |
| `ADMIN_API_KEYS` | vide | Clés d’administration de l’instance : **32 caractères minimum** (les plus courtes sont ignorées, avec une erreur au journal), préfixe `read:` pour une clé en lecture seule : elle est refusée sur toute méthode d’écriture (`POST`, `PUT`, `PATCH`, `DELETE`), routes réservées aux administrateurs comprises. Chaque usage est inscrit au journal de sécurité (empreinte de la clé, méthode, chemin). À retirer en production si rien ne s’en sert. |

### Second facteur des administrateurs de l’instance

- Un compte au rôle `admin` sans second facteur est envoyé vers `/auth/security` : la console `/admin`, toutes les fonctions d’administration et les points de terminaison `/api/auth/admin/*` (usurpation, rôles, bannissement, mots de passe) sont refusés tant qu’il n’est pas activé.
- La session elle-même doit avoir passé le code : une connexion par Google (qui ne demande pas de code) ou un appareil « de confiance » doit confirmer un code sur `/auth/security` avant d’ouvrir la console. Cinq codes faux en un quart d’heure, toutes sessions du compte confondues, ferment la session et bloquent toute nouvelle confirmation de code pour ce compte jusqu’à la fin du quart d’heure (une nouvelle connexion Google ne donne pas d’essai supplémentaire).
- Un administrateur ne peut pas désactiver son second facteur. **Téléphone et codes de secours perdus** : l’opérateur lance, dans le conteneur `tools` :

  ```sh
  pnpm -C packages/lib run security reset-2fa admin@exemple.com
  ```

  Le second facteur est supprimé, toutes les sessions du compte sont fermées, ses autorisations MCP/OAuth (jetons d’accès, jetons de rafraîchissement et consentements) sont retirées, l’action est inscrite au journal ; à la connexion suivante, l’administrateur active un nouveau second facteur et chaque client MCP doit être autorisé de nouveau.

### Clés d’API d’organisation

- Le créateur est enregistré côté serveur (table `api_key_owners`), jamais dans les métadonnées modifiables.
- Révocation automatique : retrait de l’organisation, départ, rétrogradation (hors `owner`/`admin`), bannissement ou suppression du compte. Elle a lieu au moment de l’action (crochets better-auth) et, quoi qu’il arrive (synchronisation Auth0, modification directe en base), à la première utilisation de la clé.
- **Clés existantes** (migration `0057_security_hardening`) : créateur inconnu, marquées « à revoir » ; elles **continuent de fonctionner** mais ne sont pas révoquées automatiquement. Celles qui n’avaient pas d’expiration expirent un an après la migration. La page Clés API les signale : remplacez-les puis révoquez-les.
- **Clé sans créateur enregistré** (aucune ligne `api_key_owners`, donc créée hors de la page Clés API après la migration, par exemple directement en base) : refusée dès sa première utilisation et désactivée, avec le motif « créée hors de cette page ».
- Rappels d’expiration : tâche `security-maintenance` du worker, chaque jour à 05:17 UTC, par Resend (rien n’est envoyé sans `RESEND_API_KEY`/`RESEND_FROM_EMAIL` ; la date reste visible dans la page).

### Journal de sécurité

- Console : **Admin › Journal de sécurité** (`/admin/security`), filtres par action, échecs, adresse, identifiant ou IP. La page liste aussi les réglages à corriger avant la mise en ligne.
- Enregistré : connexions réussies et échouées (adresse, jamais le mot de passe), défis et confirmations du second facteur, activation/désactivation, codes de secours régénérés, changement et réinitialisation de mot de passe, demande de changement d’e-mail, usurpation (début et fin), changement de rôle, bannissement et levée, suppression de compte, mot de passe défini par un admin, sessions révoquées, clés d’API créées/révoquées/révoquées automatiquement/rappelées, usage des clés `ADMIN_API_KEYS`, invitations, arrivées, retraits, départs et changements de rôle d’organisation, marques d’un client modifiées, rechiffrement des secrets.
- Jamais de secret : les détails dont le nom évoque un mot de passe, un jeton, une clé ou un code sont supprimés avant écriture.
- Rétention : purge quotidienne par la tâche `security-maintenance` ; à la demande : `pnpm -C packages/lib run security purge-events`.

### Effacement d’une organisation (droit à l’effacement)

- **Par le client** : Paramètres de l’organisation › « Supprimer l’organisation », pour ses administrateurs (le créateur en est un), sur le cloud seulement. Il tape le nom exact de l’organisation et son mot de passe (sans mot de passe, connexion Google : une connexion de moins de 10 minutes). Refusé pendant une usurpation. Chaque mot de passe erroné est inscrit au journal de sécurité (`org.erase_reauth_failed`) ; au-delà de 5 vérifications de mot de passe en 15 minutes pour un même utilisateur (compteur en base, partagé entre instances), la demande est refusée sans vérifier le mot de passe, et ce refus est journalisé aussi.
- **Par l’opérateur** (demande reçue par e-mail, toute instance) : **Admin › Maintenance › Effacer une organisation**, recherche par identifiant ou slug, puis nom à retaper.
- L’ancienne route better-auth `POST /api/auth/organization/delete` est fermée (404) : elle échouait dès qu’une marque existait et, sans marque, effaçait les paiements Mobile Money.
- Ce qui se passe, dans cet ordre : refus si un paiement Mobile Money peut encore être confirmé (`pending`, ou échoué/expiré depuis moins de 48 h avec une page encore payable) ou attend une décision (`review`) ; résiliation immédiate des abonnements Stripe non terminés (refus si l’instance n’a pas de clé Stripe alors qu’un abonnement est actif) ; expiration des sessions Stripe Checkout encore ouvertes du client ; arrêt des tâches planifiées des prompts ; puis, en **une seule transaction**, verrouillage des marques et des prompts (une réponse que le worker écrit au même moment attend la fin de l’effacement puis est refusée, au lieu de faire échouer l’effacement) et suppression des marques et de tout ce qui en dépend (prompts, réponses, citations, analyses, rapports, contenus…), des réglages, des événements d’usage, du fournisseur SSO, de l’organisation, de ses membres, invitations et clés d’API, et inscription `org.erased` au journal de sécurité (auteur, nom de l’organisation, nombres supprimés, abonnements résiliés).
- Une session Checkout payée quand même après l’effacement crée un abonnement que le webhook résilie aussitôt (journal `stripe_conflict`, alerte à l’opérateur, qui rembourse la première facture dans Stripe) ; un paiement Mobile Money confirmé après l’effacement n’accorde rien et passe « À vérifier » avec une alerte (voir `paiements-mobile-money.md`).
- **Conservé** (pièces de facturation) : les paiements Mobile Money (rattachement à l’organisation remis à vide), leur journal, les événements Stripe (`billing_events`), les lignes `subscription` et, chez Stripe, le client et ses factures. Les comptes utilisateurs ne sont pas supprimés : un membre peut appartenir à d’autres organisations ; la suppression d’un compte reste une action séparée.
- **Sauvegardes** : une organisation effacée disparaît de la base de production tout de suite, mais reste dans les sauvegardes chiffrées jusqu’à leur rotation (12 sauvegardes mensuelles par défaut, voir `docs/exploitation/sauvegardes.md`). La politique de confidentialité l’annonce : « au plus tard 12 mois après ». Si vous réduisez la rétention mensuelle (`BACKUP_KEEP_MONTHLY`), vous pouvez raccourcir ce délai dans `apps/web/src/lib/legal-content.ts`, jamais l’inverse.

### Rotation de `BETTER_AUTH_SECRET`

`BETTER_AUTH_SECRET` signe les sessions, chiffre les secrets des clients (`secret-box` : clés Bing, identifiants WordPress, secrets de webhooks…) et les secrets propres à better-auth (second facteur, clés de signature des jetons MCP). Procédure sans perte :

1. Générer le nouveau secret : `openssl rand -base64 32`.
2. Dans `.env` : `BETTER_AUTH_SECRET_PREVIOUS=<ancien>` (à la suite des précédents s’il y en a, le plus ancien en dernier), puis `BETTER_AUTH_SECRET=<nouveau>`.
3. Redémarrer `web` et `worker`. Tout le monde est déconnecté (les cookies de session étaient signés par l’ancien secret) ; tout ce qui est stocké reste lisible.
4. Rechiffrer : `pnpm -C packages/lib run security reseal` (conteneur `tools`). La commande indique, colonne par colonne, ce qui a été rechiffré et ce qui est illisible (valeur scellée par un secret absent de la liste : elle n’est jamais écrasée).
5. Quand elle répond « Tout est chiffré avec le secret actuel » (code de sortie 0), retirer `BETTER_AUTH_SECRET_PREVIOUS` (ou le laisser vide) et redémarrer. Ne jamais le retirer tant que `reseal` signale une valeur illisible : elle ne s’ouvrirait plus.

`sudo ./deploy/mentazia.sh rotate-secret` enchaîne ces étapes (sauvegarde, étapes 2 à 4, puis vide `BETTER_AUTH_SECRET_PREVIOUS` et redémarre seulement si `reseal` sort avec 0).

better-auth fonctionne toujours avec des secrets versionnés, rotation en cours ou non : chaque valeur qu’il chiffre (secret TOTP, codes de secours, clé privée de signature des jetons MCP, stockée sous forme de chaîne JSON) porte la version du secret qui l’a chiffrée (`$ba$<version>$…`). Retirer `BETTER_AUTH_SECRET_PREVIOUS` après le `reseal` ne change donc pas le format de lecture : ce qui a été rechiffré reste lisible avec le seul secret actuel. Les valeurs sans version, écrites avant cette mise à jour, restent lisibles avec le secret qui les a chiffrées (le secret actuel hors rotation, le plus ancien de `BETTER_AUTH_SECRET_PREVIOUS` pendant une rotation) jusqu’à ce que `reseal` les rechiffre.

Les nouvelles valeurs `secret-box` (format `v2`) portent l’identifiant de la clé et sont liées à leur colonne (données authentifiées additionnelles `table.colonne`) : copiée dans une autre colonne, une valeur ne s’ouvre plus. Les anciennes (`v1`) restent lisibles jusqu’au `reseal`. Les liens de désabonnement signés par l’ancien secret restent valables tant qu’il figure dans `BETTER_AUTH_SECRET_PREVIOUS`, puis cessent de fonctionner (les e-mails suivants portent de nouveaux liens).

### Vérification avant mise en ligne

`pnpm -C packages/lib run security check` affiche les réglages à corriger et sort avec le code 1 s’il y en a un bloquant : Turnstile absent en mode cloud avec `CLOUD_SIGNUP_ALLOWLIST=*` (bloquant ; simple avertissement si l’inscription est sur invitation), entrée d’`ADMIN_API_KEYS` trop courte (bloquant), `ADMIN_API_KEYS` défini (avertissement), `BETTER_AUTH_SECRET` trop court (bloquant), rotation inachevée, `ADMIN_TWO_FACTOR=off`. Turnstile s’active seul dès que `TURNSTILE_SECRET_KEY` et `VITE_TURNSTILE_SITE_KEY` sont présentes.

### À relier côté `deploy/` (intégrateur)

Rien n’a été écrit dans `deploy/`. À ajouter à `deploy/mentazia.sh` / `deploy/lib/admin.sh`, sur le modèle de `cmd_stripe_setup` (`compose --profile tools run --rm --no-deps tools …`) :

- `security-check` → `pnpm --silent -C packages/lib run security check` ; à appeler dans le contrôle de mise en ligne (preflight) et à rendre bloquant sur code 1 ; `configure_env` devrait demander `TURNSTILE_SECRET_KEY`/`VITE_TURNSTILE_SITE_KEY` en mode cloud.
- `reset-2fa <email>` → `pnpm -C packages/lib run security reset-2fa "$email"` (valider l’adresse comme `cmd_admin`).
- `rotate-secret` → écrire l’ancien secret dans `BETTER_AUTH_SECRET_PREVIOUS`, générer le nouveau, redémarrer `web`/`worker`, lancer `pnpm -C packages/lib run security reseal`, puis proposer de retirer `BETTER_AUTH_SECRET_PREVIOUS` si la commande sort avec 0.
- Mentionner dans le message de `cmd_admin` que l’administrateur devra activer son second facteur à sa première visite de `/admin`.
- Variables `BETTER_AUTH_SECRET_PREVIOUS`, `ADMIN_TWO_FACTOR`, `SECURITY_EVENTS_RETENTION_DAYS` à transmettre aux conteneurs `web`, `worker` et `tools`.
- `ADMIN_API_KEYS` : vérifier la longueur (≥ 32) dans `configure_env`, sans quoi la clé est ignorée après cette mise à jour.

### Autres durcissements (sans réglage)

- SSO : le plugin n’est chargé qu’en marque blanche, avec `providersLimit: 0` (aucun fournisseur ajouté par un utilisateur) ; `/api/auth/sso/register`, `update-provider`, `delete-provider`, `providers`, `get-provider`, `request-domain-verification`, `verify-domain` sont refusés dans tous les modes. Purger d’éventuelles lignes `sso_provider` créées avant la mise à jour : `DELETE FROM sso_provider;` hors marque blanche.
- Erreurs : toute erreur de base de données ou d’exécution renvoyée par une fonction serveur devient « Une erreur interne est survenue… (réf. xxxx) » ; l’original part dans les journaux et une seule fois dans Sentry, avec la même référence (étiquette `error_reference`). Les erreurs métier de l’application (classes d’erreur propres : `ApplyError`, `ClientAccessError`, `BillingAccessError`, `WordPressError`…) gardent leur message destiné au client, sans leur cause, sauf si ce message cite la base de données. Les pages, limites et identifiants envoyés aux fonctions serveur sont bornés.
- Rôle client d’agence : `/api/auth/organization/*` refuse une requête dès qu’**une** des organisations qu’elle désigne (identifiant ou slug, dans la requête ou le corps, sinon l’organisation active) est une organisation où l’appelant est client, quel que soit l’ordre dans lequel better-auth lit ces paramètres.
- Plafonds des actions coûteuses : analyse de marque (onboarding) limitée à 10 par marque et par jour, une à la fois, avec une offre active, et toujours sur le site et le nom enregistrés de la marque ; audit de site relancé à la main au plus une fois par minute et par marque, dans les 5 places d’audit simultanées du serveur ; vérification immédiate des positions de nouveaux mots-clés au plus une fois par heure (le même créneau que « Vérifier maintenant ») et prise sur le budget DataForSEO mensuel de la marque (nul sans offre active), sinon les mots-clés attendent le passage hebdomadaire ; « Relever maintenant » (positions) et l’actualisation des liens, au plus une fois par heure chacune, sont prises sur le même budget et refusées quand il ne suffit plus ; le relevé hebdomadaire des positions (0,004 $ par mot-clé et par moteur) et des liens (0,40 $ réservés par actualisation) l’est aussi : quand le budget du mois ne suffit plus, il attend le mois suivant.
- Longueurs bornées à l’écriture (interface, API v1, MCP, onboarding, collage en masse) : un prompt suivi fait 500 caractères au plus (`MAX_PROMPT_CHARS`, la limite de DataForSEO), 20 étiquettes de 50 caractères ; noms et alias 100, domaines 253, adresses 2 048, listes 50 entrées, contenu d’un actif du Kit 256 000 caractères. Un prompt plus long déjà en base n’est plus envoyé aux moteurs (le worker le signale dans Sentry) tant qu’il n’est pas raccourci.
- CSP : en production, les pages de l’application n’autorisent plus que les scripts portant le nonce de la requête (`'nonce-…' 'strict-dynamic'`, plus de `'unsafe-inline'` pour les scripts) ; le serveur de développement garde `'unsafe-inline'`.
- Cache de session réduit à 60 s ; toute écriture et toute action d’administration relisent la session en base (un compte banni ou une session révoquée ne peut plus rien modifier).
- Jetons dans les URL (partage, flux, fichiers hébergés, webhooks, Brand MCP, désabonnement) masqués dans Sentry (web, navigateur et worker).
- IndexNow (activer, envoyer, délier), le badge GEO (publier, changer le lien) et le lien public d’un audit de prospection sont réservés aux administrateurs de l’organisation ; la page Agents ne crée plus rien en lecture (la création passe par `setUpAgentsFn`) ; la liste des variables manquantes n’est montrée qu’à un administrateur, en mode local ou en développement.

## 3. Texte marketing

- FR : « Vos données sont protégées comme dans une grande entreprise : vérification en deux étapes, clés d’API nominatives qui expirent et disparaissent avec le départ de leur auteur, journal de sécurité complet, accès MCP en lecture seule au choix. »
- EN : “Your data is protected like in a large enterprise: two-step verification, named API keys that expire and leave with their creator, a full security log, and read-only MCP access when you want it.”

## 4. Limites honnêtes

- Le second facteur n’est demandé à la connexion que pour l’e-mail et le mot de passe ; une connexion Google n’en demande pas (sauf aux administrateurs, qui confirment un code avant la console, et à quiconque veut modifier son second facteur). Pour un utilisateur ordinaire connecté par Google, l’activer ne protège donc pas la connexion elle-même : la page `/auth/security` le dit. Pas de clés d’accès (passkeys) ni de codes par e-mail/SMS.
- Les clés « à revoir » (antérieures à la mise à jour) ne sont pas révoquées automatiquement : seul un administrateur peut les remplacer.
- Les jetons d’accès MCP déjà émis (JWT, une heure environ) restent valables jusqu’à leur expiration après une réinitialisation de mot de passe ; les jetons de rafraîchissement sont supprimés.
- Un compte banni ou une session révoquée garde au plus 60 s de lecture (cache de session) ; les écritures sont refusées immédiatement.
- La liaison `secret-box` porte sur la colonne, pas sur la ligne : une valeur `v2` peut encore être copiée d’une ligne à l’autre de la même colonne par quelqu’un qui écrit déjà en base (elle s’y ouvre). Les anciennes valeurs `v1` s’ouvrent dans n’importe quelle colonne tant que `reseal` ne les a pas réécrites : lancer `reseal` une fois après la mise à jour, même sans rotation. Le modèle de menace couvert est « une copie de la base ne révèle aucun secret », pas un attaquant qui écrit dans la base. Lier aussi la ligne (`table.colonne:<clé primaire>`) demanderait de rechiffrer chaque valeur et de passer la clé primaire à chaque ouverture ; non fait.
- La CSP à nonce n’a pas été vérifiée dans un navigateur réel ici : un script tiers injecté autrement que par du JavaScript (balise `<script>` écrite dans le HTML sans nonce) serait bloqué ; le formulaire Turnstile des outils publics reçoit le nonce.
- Les anciens grants MCP sans portée `api:write` (clients enregistrés avant la mise à jour) deviennent en lecture seule : reconnecter le client pour accorder l’écriture.
- Les journaux d’accès de Caddy contiennent encore les jetons des URL (côté `deploy/`).
