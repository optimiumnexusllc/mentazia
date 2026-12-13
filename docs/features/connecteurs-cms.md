# Connexions du site : Shopify, Webflow, Ghost, GitHub et webhook

## Ce que ça fait pour le client

Jusqu’ici, Mentazia appliquait le Kit GEO tout seul uniquement sur WordPress ; ailleurs, il donnait un guide à suivre à la main. Désormais, dans **Appliqué sur votre site → Connexions du site**, le client choisit la plateforme de son site, la connecte, et le bouton **Appliquer** de chaque recommandation du Kit propose directement cette plateforme (avec le même aperçu avant/après, la même vérification sur la page publique, la même annulation et le même journal que pour WordPress).

| Plateforme | Ce que Mentazia applique | Comment |
|---|---|---|
| **Shopify** | pages et articles de blog ; titre et description SEO des produits, collections, pages et articles ; FAQ (page nouvelle, ou section ajoutée à une page ou une fiche produit) ; descriptions produit enrichies ; données structurées Organization, LocalBusiness, Product, FAQPage ; redirections 301 | Admin GraphQL API 2026-10 |
| **Webflow** | pages et FAQ comme éléments d’une collection CMS choisie ; titre et description SEO des pages statiques ; publication du site à la demande | Data API v2, jeton de site |
| **Ghost** | articles et pages ; titre et description SEO ; données structurées d’un article ou d’une page | Admin API, clé d’intégration |
| **GitHub** (Next.js, Astro, Hugo, Jekyll, Eleventy…) | llms.txt, robots.txt, fichiers publics, pages et FAQ en Markdown/MDX, données structurées en JSON | une **demande de fusion** par modification, jamais d’écriture sur la branche par défaut |
| **Webhook signé** (Contentful, Sanity, Strapi, back-office maison) | tout élément du Kit, envoyé à une adresse HTTPS du client | POST signé HMAC, format versionné (ci-dessous) |

Pour chaque connexion, la page affiche **les permissions réellement vérifiées** auprès de la plateforme (oui/non, en texte), le compte ou le site trouvé, le rattachement au domaine vérifié de la marque, la date du dernier test, et permet de **tester**, **remplacer les identifiants** (les nouveaux ne remplacent les anciens qu’une fois testés), **déconnecter** (avec l’endroit où révoquer le jeton côté plateforme) et de consulter le **journal des connexions**.

Garanties :
- **Brouillon par défaut.** Un contenu (page, article, FAQ, section ajoutée) n’est publié que si l’administrateur a activé « Autoriser la publication directe » pour cette connexion **et** coche « Je confirme la publication ». Sur Shopify, une section prévue pour une fiche produit existante reste, en brouillon, dans un champ méta (`mentazia.draft_…`) sans toucher la description en ligne ; elle n’y entre qu’après confirmation (validation humaine des descriptions enrichies).
- **Annulation fidèle.** Mentazia garde l’état d’avant. Une page créée est supprimée ; un titre SEO retrouve sa valeur d’avant **seulement s’il n’a pas été retouché depuis** (sinon il est laissé tel quel et le journal le dit) ; une section ajoutée est entourée de marqueurs `<!-- mentazia:<id> -->` et c’est elle seule qui est retirée ; une redirection retrouve sa cible d’avant ou disparaît. Sur GitHub : une demande ouverte est fermée (et sa branche supprimée) ; une demande déjà fusionnée donne lieu à une **demande d’annulation** qui remet les fichiers d’avant, et la modification reste « Appliquée » (annulation en attente, avec le lien) tant que cette demande n’est pas fusionnée ; « Annuler » de nouveau ne rouvre pas de seconde demande.
- **Pas de demi-modification.** Quand une application en plusieurs étapes échoue en route (page créée puis champ SEO refusé, élément Webflow créé puis publication refusée), Mentazia défait ce qu’il venait de faire ; s’il ne peut pas (plateforme indisponible), la modification reste suivie, marquée « Appliquée » avec l’erreur, et « Annuler » la retire.
- **Changer de canal.** Appliquer un élément par un autre canal (par exemple Shopify au lieu d’« Hébergé ») retire d’abord la version posée par le canal précédent. Une nouvelle version sur GitHub ne rouvre pas d’annulation pour une demande déjà fusionnée : la nouvelle demande part de ce qui est fusionné (une demande encore ouverte est fermée).
- **Suivi de l’état réel.** « Tester la connexion » repère aussi ce qui a disparu côté site (demande de fusion fermée sans fusion, page ou élément supprimé) et le marque « Annulé » dans Mentazia.
- **Sécurité.** Rien n’est écrit tant que la propriété du site n’est pas vérifiée, ni si la boutique, le site Webflow ou le blog Ghost n’est pas sur le domaine vérifié ; seuls les administrateurs connectent, appliquent et annulent (vérifié dans la fonction serveur, puis de nouveau dans la bibliothèque) ; les identifiants sont scellés (AES-256-GCM, `secret-box`), seul un indice masqué est gardé en clair ; toute requête vers une adresse fournie par le client (Ghost, webhook) passe par une connexion épinglée sur une adresse IP publique (anti-SSRF) ; limites de débit des plateformes respectées (Shopify : attente du seau de coût signalé par `extensions.cost` ; Webflow : 60 requêtes/min par jeton, une requête dont le tour est à plus de 10 s est refusée (« réessayez ») plutôt qu’envoyée trop tôt, et `Retry-After` ; GitHub : limite principale jusqu’à `x-ratelimit-reset`, limite secondaire selon `retry-after` ou au moins une minute, jamais présentée comme un manque de permission) ; idempotence (même version déjà appliquée = rien n’est renvoyé ; même branche GitHub = même demande ; webhook : une clé par application, gardée d’une nouvelle tentative à l’autre). Changer l’adresse où partent les identifiants (boutique Shopify, adresse Ghost, adresse du webhook) demande de les saisir de nouveau (« Remplacer les identifiants ») : un simple réglage ne peut pas les envoyer ailleurs.
- **Shopify, écritures sûres.** Les créations (page, article, redirection) ne sont envoyées qu’une fois : Shopify ne leur donne pas de clé d’idempotence, et une erreur 5xx peut arriver après l’écriture ; Mentazia vérifie d’abord que l’adresse est libre, puis, après une erreur, cherche ce qu’il a demandé et ne le reprend à son compte que s’il n’existait pas avant. Les jetons expirants sont rafraîchis un seul à la fois par boutique (verrou sur la ligne en base) et la nouvelle paire jeton / jeton de rafraîchissement est gardée aussitôt, comme Shopify le demande. Une redirection ne part jamais vers une autre origine (`//…`, `\`, autre domaine que celui de la marque), en plus de la validation commune.

### Choix techniques, honnêtement

- **Shopify et les données structurées** : Mentazia écrit le JSON-LD dans des champs méta `mentazia.jsonld` (de la boutique, d’un produit, d’une collection, d’une page ou d’un article), et un **extrait Liquid à coller une fois** dans `layout/theme.liquid` les imprime en HTML statique (lu par tous les robots, y compris ceux des IA). Nous n’avons pas fait de *Theme App Extension* : elle exige une application construite avec Shopify CLI, déployée et (pour l’App Store) relue par Shopify — à envisager quand l’application publique sera listée. L’extrait est affiché dans la carte Shopify ; les textes y sont rendus inoffensifs (`<` et `>` remplacés) car le filtre `json` de Liquid ne les échappe pas forcément.
- **Shopify, connexion** : depuis le 1er janvier 2026, on ne peut plus créer d’« application personnalisée » dans l’admin Shopify. Trois voies sont donc prises en charge : (1) **application du Dev Dashboard** du marchand, installée sur sa boutique, dont il donne l’identifiant et le secret client — Mentazia obtient un jeton de 24 h par *client credentials* et le renouvelle ; (2) **jeton `shpat_`** d’une ancienne application personnalisée ; (3) **application publique Mentazia** en un clic (OAuth avec jetons hors-ligne expirants et rafraîchis, obligatoires pour les applications créées depuis le 1er décembre 2026).
- **GitHub** : jeton **à portée fine** limité au dépôt (Contents et Pull requests en lecture/écriture). Pas d’application GitHub : elle demanderait une clé privée à l’opérateur et un parcours d’installation, pour un gain faible ici. Les permissions d’écriture sont vérifiées **sans rien écrire** (une référence vers un commit inexistant et une demande vers une branche inexistante : GitHub répond 422 si l’on a le droit, 403 sinon).
- **Webflow et le JSON-LD** : l’API *Custom Code* n’accepte que les jetons d’applications OAuth Webflow, pas les jetons de site, et elle n’enregistre que du JavaScript (≤ 2 000 caractères en ligne). Le JSON-LD n’est donc pas proposé via Webflow ; les canaux « Hébergé » et « À la main » restent disponibles.

## Pour l’opérateur

**Tables** (`packages/lib/src/db/schema-cms.ts`, migration `0047_cms_connectors.sql`) : `brand_connectors` (une connexion par marque et plateforme, identifiants scellés), `connector_events` (journal des connexions), `connector_oauth_states` (état anti-CSRF des installations Shopify en cours, haché, 10 min, usage unique). Les applications et annulations restent dans `apply_events` (canal = `shopify`, `webflow`, `ghost`, `github`, `webhook`).

**Variables d’environnement** (facultatives, seulement pour la connexion Shopify en un clic) :
- `SHOPIFY_API_KEY` — identifiant client de l’application publique Mentazia ;
- `SHOPIFY_API_SECRET` — son secret client (vérifie le HMAC du retour OAuth et des webhooks Shopify).

`BETTER_AUTH_SECRET` scelle les identifiants : le changer oblige les clients à reconnecter leurs plateformes. `APP_URL` sert à construire l’adresse de retour OAuth.

**Créer l’application Shopify publique** (une fois) :
1. Dev Dashboard Shopify → *Create app* → nom « Mentazia ».
2. *App URL* : `https://app.mentazia.com/` ; *Allowed redirection URL* : `https://app.mentazia.com/api/connectors/shopify/callback` (exactement).
3. Accès : `write_content`, `write_products`, `write_online_store_navigation` (Mentazia refuse une installation qui en accorde moins).
4. Webhooks (version 2026-10), vers `https://app.mentazia.com/api/connectors/shopify/webhooks` : `app/uninstalled` (Mentazia oublie alors la boutique), et les trois sujets de confidentialité obligatoires `customers/data_request`, `customers/redact`, `shop/redact` (Mentazia ne garde aucune donnée client Shopify ; `shop/redact` efface aussi la connexion). La route lit au plus 256 Ko (même envoyés par morceaux), vérifie le HMAC, exige que `X-Shopify-Shop-Domain` soit la boutique nommée dans le corps (`myshopify_domain` / `shop_domain`), ignore une livraison déjà traitée (`X-Shopify-Webhook-Id`, gardé 6 h en mémoire) ou déclenchée il y a plus de 6 h (`X-Shopify-Triggered-At` ; Shopify réessaie 8 fois en 4 h).
5. Mettre l’identifiant et le secret dans `SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET`, redéployer. La carte Shopify affiche alors « Installer sur Shopify ». Distribution : *custom distribution* pour quelques boutiques, ou soumission à l’App Store.

Sans ces variables, les marchands connectent leur boutique avec leur propre application du Dev Dashboard (le texte d’aide de la carte l’explique).

**Webhook générique — contrat v`2026-12-01`** (à transmettre aux équipes techniques des clients) :

En-têtes : `content-type: application/json`, `x-mentazia-event` (`ping`, `asset.apply`, `asset.revert`), `x-mentazia-delivery` (UUID, identique d’une nouvelle tentative à l’autre), `idempotency-key` (une clé neuve à chaque application, identique d’une nouvelle tentative à l’autre ; la clé d’une annulation découle de celle de l’application qu’elle défait : une annulation relancée garde la même, l’application et l’annulation suivantes en ont de nouvelles), `x-mentazia-timestamp` (secondes Unix), `x-mentazia-signature` = `sha256=` + HMAC-SHA256 hexadécimal du texte `` `${timestamp}.${corps brut}` `` avec le secret `mzwh1_…` affiché une fois à la connexion (même schéma que les alertes Mentazia). Refuser une signature fausse ou un horodatage de plus de 5 minutes.

```json
{
  "version": "2026-12-01",
  "type": "asset.apply",
  "id": "8d0c…",
  "createdAt": "2026-12-13T12:00:00.000Z",
  "brand": { "id": "brand_…", "domain": "exemple.com" },
  "mode": "draft",
  "asset": {
    "id": "6f1c…",
    "kind": "faq",
    "payloadHash": "…",
    "payload": { "heading": "FAQ", "items": [{ "question": "…", "answer": "…" }] },
    "html": "<section class=\"mentazia-faq\">…</section>",
    "jsonld": { "@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [] }
  }
}
```

`kind` et `payload` suivent `packages/lib/src/kit/contract.ts` (jsonld, faq, page, page-update, meta, llms-txt, robots-rules, redirect, local-business, product-feed, file). `mode` vaut `draft`, `publish` ou `null` (modification technique). Réponse attendue : 2xx, éventuellement `{"status": "draft"|"live", "link": "https://…" (http ou https seulement, sinon ignoré), "changes": [{"label", "before", "after"}], "receipt": {…}}` ; le `receipt` est renvoyé tel quel dans `asset.revert` (`{"type": "asset.revert", "asset": {"id", "kind"}, "receipt": {…}}`) pour annuler. `ping` (au test de connexion) : répondre 2xx, idéalement `{"ok": true}` après avoir vérifié la signature. Erreurs réseau, 429 et 5xx : deux nouvelles tentatives (1 s puis 2 s) ; 4xx : pas de nouvelle tentative, l’échec est journalisé ; redirections refusées.

Exemple de vérification (Node.js) :

```js
const expected = "sha256=" + crypto.createHmac("sha256", process.env.MENTAZIA_SECRET).update(`${req.headers["x-mentazia-timestamp"]}.${rawBody}`).digest("hex");
const ok = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers["x-mentazia-signature"] ?? ""))
  && Math.abs(Date.now() / 1000 - Number(req.headers["x-mentazia-timestamp"])) < 300;
```

**Pour l’intégrateur**
- Le canal est un **registre** (`packages/lib/src/apply/registry.ts`) : un pilote déclare `state`, `supports`, `preview`, `apply`, `undo` (qui peut répondre « en attente » avec un nouvel état d’annulation), et au besoin `supersede` (faire place à une nouvelle version sur le même canal), `verify` et `gone` ; `revertAsset` renvoie `pending`, `link` et `note` ; une `ApplyError` peut porter `leftover` (l’état d’annulation des étapes qu’un pilote n’a pas pu défaire) ; le service d’application (`service.ts`) s’occupe pour tous des droits, verrous, limites, journal et état d’annulation. Les connecteurs s’y inscrivent dans `packages/lib/src/connectors/register.ts` (importé par `service.ts`) ; le canal Edge peut s’y inscrire de la même façon avec `registerChannel`.
- `ApplyChannel` accepte désormais l’identifiant d’un pilote ; `ChannelInfo.drivers`, `ApplyResult.note` et le champ `channel` des fonctions serveur (expression régulière au lieu d’une énumération) ont changé en conséquence.
- `pinnedRequest` accepte PUT, PATCH et DELETE (le corps est envoyé pour toute méthode autre que GET).
- La section s’affiche dans la page existante **Appliqué sur votre site** (barre latérale : Agir) : rien à ajouter dans la barre latérale.
- Deux routes publiques nouvelles : `/api/connectors/shopify/callback` et `/api/connectors/shopify/webhooks` (`routeTree.gen.ts` régénéré).

## Texte marketing

**FR** — Votre site n’est pas sous WordPress ? Mentazia applique aussi vos correctifs GEO sur Shopify, Webflow, Ghost, les sites statiques via GitHub et n’importe quel CMS headless. Fiches produits, FAQ, pages, titres, données structurées : vous voyez l’avant/après, vous validez, c’est en ligne — et chaque modification s’annule d’un clic.

**EN** — Not on WordPress? Mentazia also applies your GEO fixes on Shopify, Webflow, Ghost, static sites through GitHub and any headless CMS. Product pages, FAQs, pages, titles, structured data: you see the before and after, you approve, it goes live — and every change undoes in one click.

## Limites honnêtes

- **Shopify** : le JSON-LD n’apparaît qu’une fois l’extrait Liquid collé dans le thème (la vérification le dit : « absent » tant qu’il manque). robots.txt et llms.txt ne sont pas écrits via Shopify (canaux « Hébergé » ou « À la main »). La page d’accueil n’a pas de titre SEO modifiable par l’API. Les redirections Shopify sont toujours des 301 (une redirection 302 du Kit n’est pas proposée) et Shopify ne les applique que si l’ancienne adresse n’existe plus. Les tests reproduisent les réponses documentées ; aucun appel réel n’a pu être fait depuis l’environnement de développement.
- **Webflow** : pas de JSON-LD (voir plus haut) ; titres SEO des pages de modèle de collection non pris en charge ; les réglages de page n’apparaissent qu’après publication du site, et « Publier le site » publie **tout** ce qui attend dans Webflow (Webflow limite à une publication par minute). Un jeton dépassant la limite (`Retry-After` de 60 s) reçoit « réessayez dans une minute » plutôt qu’une attente.
- **Ghost** : pas de JSON-LD pour tout le site (les intégrations ne peuvent pas modifier les réglages : Ghost → Réglages → Injection de code, à la main) ; pas d’ajout de section ni de FAQ dans un article existant (Ghost reconvertirait tout le contenu) ; pas de redirections.
- **GitHub** : rien n’est en ligne avant la fusion **et** le déploiement du site ; les fichiers JSON-LD doivent être inclus par le gabarit du site (la demande de fusion l’explique) ; si le site génère son robots.txt par code (`app/robots.ts` de Next.js…), le fichier `public/robots.txt` proposé peut entrer en conflit. L’annulation d’une demande fusionnée ouvre une demande qu’il faut fusionner à son tour ; la modification n’est marquée « Annulé » qu’au test de connexion qui suit cette fusion. Si l’on change de canal pendant qu’une telle annulation attend, la demande d’annulation reste dans le dépôt mais Mentazia ne la suit plus (la note du résultat donne son lien).
- **Webhook** : l’aperçu est local (ce qui sera envoyé), pas un essai à blanc chez le destinataire ; ce que fait le destinataire est de sa responsabilité.
- **Ré-appliquer une nouvelle version** annule d’abord la précédente puis applique la nouvelle : une page créée est donc recréée (nouvelle adresse interne de la plateforme). Si la nouvelle échoue après le retrait de l’ancienne, l’élément est marqué « Échec » (plus rien n’est prétendu en place).
- **Shopify** : après une erreur 5xx sur une création, Mentazia ne reprend une page, un article ou une redirection à son compte que s’il le retrouve (même adresse, même cible) ; sinon l’échec est signalé, sans seconde création. Le verrou de rafraîchissement des jetons tient la ligne pendant l’appel au serveur de jetons (au plus 20 s).
- Les limites de débit, le rythme par jeton et les identifiants de livraisons Shopify déjà vues sont tenus en mémoire (un redémarrage remet les compteurs à zéro ; la fenêtre de 6 h borne les rejeux). L’état des demandes de fusion et des pages supprimées est relu au test de connexion, pas en continu.
