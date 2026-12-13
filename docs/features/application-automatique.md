# Appliqué sur votre site (application automatique)

## Ce que ça fait pour le client

Les recommandations du Kit GEO (données structurées, FAQ, pages, titres et descriptions, llms.txt, règles robots.txt, redirections, fiche établissement, flux produits, fichiers) ont un bouton **Appliquer**. Avant tout envoi, le client voit **ce qui va changer, avant et après**. Il choisit comment l’appliquer :

- **Extension WordPress** (Mentazia GEO 1.3.0) : la modification est faite sur le site en un clic. Les contenus (nouvelle page, bloc FAQ, section ajoutée) sont **enregistrés en brouillon**, visibles des seuls éditeurs, sauf si l’administrateur du site a autorisé la publication **et** que la personne coche « Je confirme la publication » dans Mentazia. Avec Yoast ou Rank Math, les titres et descriptions vont dans leurs propres champs et le JSON-LD est fusionné dans leur graphe (pas de doublon).
- **Hébergé par Mentazia** (sites non WordPress) : llms.txt, JSON-LD et fichiers servis à une adresse fixe (`app.mentazia.com/api/hosted/<jeton>/…`), avec un script d’une ligne pour le JSON-LD et une redirection 301 pour llms.txt.
- **À la main** : les blocs HTML/JSON-LD statiques à copier, et où les coller sur Wix, Shopify, Webflow, Squarespace ou un site sur mesure (règles Apache, Nginx, Netlify, Vercel pour les redirections). C’est l’option conseillée en premier hors WordPress : tous les robots des IA lisent du HTML statique.

Après application, Mentazia **relit la page publique** (sans connexion, sans JavaScript, comme un robot) et dit si la modification est bien là ; pour llms.txt, robots.txt et le JSON-LD du site, l’**audit technique est relancé** et le nouveau score affiché. Chaque modification peut être **annulée** (le site retrouve l’état d’avant ; une page créée part à la corbeille). La page **Appliqué sur votre site** (barre latérale) montre la connexion WordPress (version, Yoast, Rank Math, WooCommerce, autorisations), le canal hébergé et le **journal** complet (qui, quand, quoi, par quel canal, avant/après, vérifications). Une annulation faite dans WordPress apparaît dans Mentazia au test de connexion suivant. Appliquer un élément par un autre canal que la fois précédente retire d’abord la version posée par l’ancien canal (un fichier hébergé, une modification WordPress, un champ Shopify…), pour ne jamais laisser deux versions en place ; si la nouvelle application échoue ensuite, l’élément passe en « Échec ». Dans la fenêtre d’application, changer de canal repart en brouillon et la case « Je confirme la publication » doit être cochée de nouveau ; GitHub n’ouvre qu’une demande de fusion, jamais une publication.

Sécurité :
- seuls les administrateurs de l’organisation appliquent, prévisualisent et annulent (vérifié dans la fonction serveur puis à nouveau dans `packages/lib/src/apply`) ;
- rien n’est envoyé à l’extension tant que la propriété du site n’est pas vérifiée (`site-ownership.ts`), et uniquement à l’adresse HTTPS du site de la marque, par une connexion épinglée sur une adresse publique (anti-SSRF) ; toute URL d’un élément doit être sur le domaine vérifié ;
- chaque requête est signée (HMAC-SHA256 sur horodatage, nonce unique, méthode, route et empreinte du corps) avec le secret collé dans WordPress ; l’extension refuse une signature fausse, une requête de plus de 5 minutes ou déjà reçue, et signe sa réponse (Mentazia refuse une réponse non signée) ;
- côté WordPress : interrupteur « Accepter les modifications de Mentazia » (désactivé par défaut ; désactivé = rien n’est accepté ni affiché), autorisation de publication séparée, 120 requêtes/heure, corps ≤ 256 Ko, HTML filtré par `wp_kses_post`, JSON-LD réencodé (ne peut pas fermer sa balise), redirections seulement d’une page du site vers une autre, aucune exécution de code ; journal et bouton « Annuler » par modification et « Annuler toutes les modifications » ;
- côté Mentazia : validation par le contrat zod du Kit puis par nos limites (tailles, profondeur JSON-LD, noms de robots, types de fichiers), 30 actions / 10 min par marque, une action à la fois par élément, idempotence (même version déjà appliquée = rien n’est renvoyé, journalisé « Déjà en place ») ;
- la route publique des fichiers hébergés : jeton aléatoire, lecture seule, 120 requêtes/min par adresse, `Content-Security-Policy: sandbox` et `nosniff`.

## Pour l’opérateur

- Tables (`packages/lib/src/db/schema-apply.ts`) : `brand_wordpress_links` (secret scellé par secret-box), `apply_events` (journal), `brand_hosted_sites`, `brand_hosted_files`. Migration `0045_apply_channel.sql` : **elle crée aussi `geo_kit_assets`** (table du Kit, sans migration au moment du développement) — à dédoublonner avec la migration de l’équipe du Kit lors de la fusion.
- Variables : aucune nouvelle. `APP_URL` sert à construire les adresses hébergées ; `BETTER_AUTH_SECRET` scelle les secrets d’appairage (le changer oblige à recréer un code de connexion).
- Appairage : Mentazia → marque → Appliqué sur votre site → WordPress → « Créer un code de connexion » (affiché une seule fois) → WordPress → Réglages → Mentazia GEO → « Code de connexion » + « Accepter les modifications de Mentazia » → « Tester la connexion » dans Mentazia.
- L’extension doit être reconstruite (`apps/web/scripts/build-wordpress-plugin.ts`) pour publier la 1.3.0.
- Limites de débit en mémoire (redémarrage = compteurs remis à zéro).

## Texte marketing

**FR** — Des recommandations aux résultats, en un clic. Mentazia applique sur votre site les correctifs GEO que vous approuvez — données structurées, FAQ, pages, titres, llms.txt — avec un aperçu avant/après, une vérification sur la page en ligne et une annulation à tout moment. WordPress en un clic ; Wix, Shopify, Webflow et Squarespace pas à pas.

**EN** — From recommendations to results, in one click. Mentazia applies the GEO fixes you approve to your site — structured data, FAQs, pages, titles, llms.txt — with a before/after preview, a check on the live page and an undo at any time. One click on WordPress; step by step on Wix, Shopify, Webflow and Squarespace.

## Limites honnêtes

- Le JSON-LD ajouté par le script hébergé est lu par Google, mais **pas par la plupart des robots des IA** (ChatGPT, Claude, Perplexity n’exécutent pas le JavaScript). L’interface le dit et propose d’abord le bloc statique.
- llms.txt hébergé repose sur une redirection 301 depuis le site du client ; la plupart des lecteurs la suivent, mais le fichier déposé à la racine reste le plus sûr. Squarespace ne permet pas de modifier robots.txt.
- Le flux produits automatique n’existe que pour WooCommerce (formats OpenAI, Google Merchant, JSON ; 500 produits). Sans WooCommerce : instructions seulement.
- Les règles `robots-rules` du contrat sont interprétées comme des **noms de robots** (`allow` → `Allow: /`, `disallow` → `Disallow: /`), ajoutées seulement pour les robots que robots.txt ne nomme pas déjà ; pas de règles par chemin.
- Les redirections restent sur le même site (pas vers un autre domaine).
- FAQ et sections ajoutées sont affichées après le contenu de la page (filtre `the_content`), pas insérées dans l’éditeur : elles ne sont donc pas modifiables dans Gutenberg. Les titres écrits dans Yoast/Rank Math restent si l’extension est désinstallée sans « Annuler toutes les modifications ».
- La vérification lit la page publique : une page derrière un pare-feu, un cache très agressif ou un rendu uniquement JavaScript peut donner « absent » ou « injoignable ».
- Le bouton « À la main » enregistre que le client a fait la modification lui-même ; la vérification dit ensuite si c’est vrai.
