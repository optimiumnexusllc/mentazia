# Vérification du site et droits des administrateurs

## 1. Ce que ça fait pour le client

- **Vérifier votre site** : avant de relier Google Search Console ou Google Analytics 4, la marque prouve que son site lui appartient. Une carte « Vérifier votre site » (Référencement → Connexions, et Trafic IA → Installation) propose trois méthodes, une seule suffit :
  1. un fichier texte contenant le code, à `/.well-known/mentazia-verification.txt` (ou `/mentazia-<code>.txt`) ;
  2. une balise `<meta name="mentazia-site-verification" content="…">` dans le `<head>` de la page d’accueil (l’extension WordPress Mentazia GEO l’ajoute quand on colle le code dans ses réglages) ;
  3. un enregistrement DNS TXT `mentazia-site-verification=…` sur le domaine principal.
- Une propriété Search Console n’est acceptée que sur le domaine vérifié (`sc-domain:exemple.com` ou un sous-domaine, ou `https://(www.)exemple.com/`). Une propriété GA4 n’est acceptée que si l’un de ses flux web mesure ce domaine. Une propriété déjà lue par une autre organisation pour un site vérifié est refusée.
- Les marques reliées avant cette vérification : la synchronisation (manuelle et nocturne) s’arrête avec le message « Vérifiez d’abord votre site » ; les données déjà relevées sont conservées mais masquées jusqu’à la vérification.
- **Droits** : seuls les administrateurs (rôle admin ou owner) de l’organisation peuvent relier ou délier Search Console, Bing, GA4 et WordPress, créer ou révoquer la clé de collecte, vérifier le site, créer ou révoquer des liens de partage et des flux, programmer les envois de rapports, publier le badge GEO ou changer son lien, activer et lancer IndexNow, et créer ou désactiver le lien public d’un audit de prospection (`/pitch/…`). Les autres membres voient ces réglages en lecture seule, avec une explication. L’adresse du webhook d’alertes du Trafic IA n’est montrée en entier qu’aux administrateurs ; les autres membres n’en voient que le domaine, car l’adresse sert de secret.
- **WordPress** : changer l’adresse du site ou l’identifiant efface le mot de passe d’application enregistré ; il faut le saisir à nouveau. Un brouillon envoyé à un ancien site, ou mis à la corbeille dans WordPress, est recréé comme nouveau brouillon au prochain envoi.
- **Désinscriptions** : une adresse désinscrite d’un rapport reste désinscrite même si l’expéditeur la remet dans la liste ; elle est affichée « désinscrite ». Seule la personne peut se réinscrire depuis le lien de son e-mail.

## 2. Pour l’opérateur

- Migration `0043_site_ownership.sql` : table `brand_site_verifications` (RLS, cascade sur `brands`), colonne `content_drafts.wordpress_site_url` (remplie depuis le réglage WordPress actuel pour les brouillons déjà envoyés), index unique sur `organization_free_plans.activated_by_user_id`. **Attention** : la migration supprime d’abord les doublons éventuels de `organization_free_plans` (même personne, plusieurs organisations : seule la plus ancienne garde l’offre gratuite). À vérifier en production avant d’appliquer : `select activated_by_user_id, count(*) from organization_free_plans group by 1 having count(*) > 1;`
- Aucune nouvelle variable d’environnement. GA4 utilise désormais aussi l’API **Google Analytics Admin** (`analyticsadmin.googleapis.com`, lecture des flux de données) : l’activer dans le projet Google Cloud du compte de service (`GOOGLE_SERVICE_ACCOUNT_JSON`), en plus de l’API Data.
- Le serveur doit pouvoir faire des requêtes DNS (TXT) et HTTP sortantes vers les sites des clients (via `safeFetch`, qui refuse les adresses privées).
- Après déploiement, prévenir les clients qui ont déjà relié Search Console ou GA4 : leur synchronisation est en pause jusqu’à la vérification.

## 3. Texte marketing

- FR : « Vos données Search Console et Google Analytics ne sont lues qu’après une vérification de votre site : personne d’autre ne peut les afficher. »
- EN: “Your Search Console and Google Analytics data are only read once your site is verified: no one else can display them.”

## 4. Limites

- La vérification porte sur le domaine du site web de la marque ; si ce site change, il faut vérifier à nouveau.
- Une nouvelle vérification qui échoue retire la précédente (comme chez Google). Mentazia ne revérifie pas automatiquement chaque nuit.
- Les données de couverture d’indexation (onglet Indexation) déjà relevées avant la vérification restent visibles ; seules les nouvelles synchronisations s’arrêtent.
- Deux organisations qui contrôlent réellement le même site (agence et client) ne peuvent pas relier la même propriété : la seconde doit passer par le support.
