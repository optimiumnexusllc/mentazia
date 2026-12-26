# Outils pour les agences et offre gratuite

## 1. Ce que ça fait, pour un client

Une agence suit une marque par client. Sur chaque marque, la page **Partage et rapports** (menu de la marque, sous « Rapport client ») réunit trois outils :

- **Tableau de bord partagé.** L’agence crée un lien (avec un libellé, et une date d’expiration si elle veut) et l’envoie à son client. Le client ouvre une page en lecture seule, aux couleurs de l’agence (logo, couleur, contact de la marque blanche) : visibilité dans les réponses des IA, variation, part de voix face aux concurrents, courbe jour par jour, visibilité par assistant (ChatGPT, Gemini…), sources les plus citées, ton des réponses et extraits récents. Il choisit la période (7, 30 ou 90 jours). Il ne voit rien d’autre : aucune autre marque, aucun réglage, aucune action possible. L’agence voit combien de fois chaque lien a été ouvert, et quand pour la dernière fois, et peut le révoquer à tout moment.
- **Envoi automatique du rapport.** Le rapport PDF existant part tout seul, le 1er du mois (30 derniers jours) ou chaque lundi (7 derniers jours), en français ou en anglais, à 10 destinataires au plus. L’e-mail résume les chiffres clés, joint le PDF et contient le lien vers le tableau de bord en ligne. Il porte le nom de l’agence comme expéditeur et répond à son adresse de contact. Chaque destinataire peut se désinscrire en un clic ; l’agence le voit. Un bouton « M’envoyer un test » envoie le même e-mail à la personne qui clique (jamais au client). L’historique montre chaque envoi : envoyé, échec ou désinscrit. Un rapport qui ne peut pas être construit (PDF, données) apparaît aussi en échec pour chaque destinataire. Un échec n’y montre qu’une référence (« Échec de génération ou d’envoi (référence …) ») : l’erreur elle-même, qui peut contenir une requête interne ou la réponse du fournisseur d’e-mails, part dans les journaux du worker avec la même référence, et dans Sentry ; un envoi sauté parce que la marque est désactivée ou que l’offre n’inclut plus les rapports y figure comme « non envoyé ». Le rapport suivant part à sa date habituelle, et « dernier envoi » ne bouge que si un e-mail est vraiment parti.
- **Flux de données.** Une adresse privée renvoie, en CSV ou JSON, les chiffres quotidiens de la marque par modèle IA : date, modèle, réponses analysées, visibilité, mentions, citations, part de voix, sentiment. Dans Google Sheets, `=IMPORTDATA("…")` suffit (Google recharge environ toutes les heures) ; Looker Studio lit ensuite la feuille. La page explique la marche à suivre.

Ces outils sont inclus dans les offres **Pro, Business et Agency** (comme la marque blanche). Hors cloud (auto-hébergé), tout est disponible.

**Pourquoi par marque et pas dans les réglages de l’organisation ?** Chaque lien, programmation et flux ne concerne qu’une marque (un client) ; une page d’organisation obligerait à choisir la marque à chaque action et rendrait plus facile une erreur de destinataire. La marque blanche, elle, reste au niveau de l’organisation (identité de l’agence), et la page y renvoie.

### Nouvelles offres

| Offre | Prix (USD/EUR) | FCFA | Marques | Prompts | Moteurs | Relevé |
|---|---|---|---|---|---|---|
| Free | 0 | 0 | 1 | 10 | ChatGPT seul | 1 fois par semaine |
| Agency | 999 $/mois, 9 990 $/an | 499 000 / mois | 25 | 750 | 4 au choix | 4 fois par jour, 50 associations premium incluses |

- **Free** se prend sans carte bancaire, depuis la page de choix d’offre (« Choisir l’offre gratuite »), par un administrateur, **une seule organisation gratuite par personne**. Une organisation gratuite passe à une offre payante depuis Facturation (le paiement Stripe prend alors le dessus ; si l’abonnement s’arrête un jour, l’organisation revient à Free au lieu d’être bloquée).
- **Agency** prolonge la grille : Business = 5 marques / 649 $ (130 $ par marque), Agency = 25 marques / 999 $ (40 $ par marque). En face, Peec AI Scale coûte 795 $/mois pour 25 projets clients et environ 65 000 réponses IA par mois ([grille agences Peec](https://peec.ai/pricing-agencies)) ; Agency en mesure jusqu’à environ 360 000 (750 prompts × 4 moteurs × 4 fois par jour), avec marque blanche, rapports automatiques et flux pour Looker Studio. Le prix reste sous les 1 000 $ psychologiques, à 1,5 fois Business pour 5 fois plus de marques : le saut est net pour une agence qui dépasse 5 clients. Le prix FCFA suit le rapport des autres offres (environ 500 FCFA pour 1 $).

### Limite d’utilisateurs

Mentazia n’impose aucune limite d’utilisateurs par offre (la grille dit « illimité »). Le plafond technique du plugin organisation de better-auth est relevé à 5 000 membres et 500 invitations en attente par organisation (`MAX_ORG_MEMBERS`, `MAX_PENDING_INVITATIONS` dans `packages/config/src/roles.ts`), une simple protection contre les abus. Voir aussi `docs/features/portefeuille-agences.md` (rôle « client »).

## 2. Pour l’opérateur

- **Migration** : `packages/lib/src/db/migrations/0042_agency_sharing.sql` (tables `brand_access_links`, `client_report_schedules`, `client_report_deliveries`, `client_report_unsubscribes`, `organization_free_plans`, toutes avec RLS et suppression en cascade).
- **Stripe** : relancer `sudo ./deploy/mentazia.sh stripe-setup` pour créer les prix de l’offre Agency (clés `elmo_cloud_agency_monthly` et `elmo_cloud_agency_annual`, en USD, EUR et FCFA). Free n’a pas de prix Stripe.
- **E-mail** : rien de nouveau, `RESEND_API_KEY` et `RESEND_FROM_EMAIL` suffisent. Le nom affiché devient celui de l’agence (`"Agence X" <adresse de RESEND_FROM_EMAIL>`), l’adresse d’envoi ne change pas.
- **Worker** : nouvelle file `client-reports`, planifiée chaque heure à hh:17 UTC ; les rapports sont dus à 07:10 UTC et partent donc vers 07:17. Désactivée en mode démo et marque blanche, sans Resend, ou avec `CLIENT_REPORTS=off`.
- **Variables utilisées** : `APP_URL` (adresse des liens envoyés et affichés), `BETTER_AUTH_SECRET` (signature des liens de désinscription et chiffrement du jeton du lien joint aux e-mails).
- **Robots** : la page `/partage/…` porte `noindex, nofollow` et `referrer: no-referrer` ; le flux renvoie `X-Robots-Tag: noindex`. Ajouter `Disallow: /partage/` et `Disallow: /api/feed/` au robots.txt de l’application (fichier du site vitrine, `apps/web/src/marketing/feeds.ts`, non modifié ici) est conseillé.

### Sécurité

- Jetons de 32 octets aléatoires (`mzd_…` tableau de bord, `mzf_…` flux) ; seule leur empreinte SHA-256 est stockée, comparée à nouveau en temps constant. Le lien complet n’est montré qu’à la création. Seul le lien joint aux e-mails automatiques est en plus conservé chiffré (AES-256-GCM, `secret-box`), pour pouvoir le remettre dans chaque e-mail ; il apparaît dans la liste comme « Utilisé par l’envoi automatique » et peut être révoqué comme les autres (un nouveau est alors créé au prochain envoi).
- Un jeton ouvre une seule marque ; un jeton révoqué, expiré, d’un autre type ou mal formé renvoie « lien indisponible » (page) ou 404 (flux). Révoquer un lien vide aussi son cache.
- Limites de débit en mémoire : 120 ouvertures par minute et par lien (tableau de bord), 30 lectures par 10 minutes et par lien (flux, réponse 429), 5 tests d’e-mail par 10 minutes et par marque. Cache de 5 minutes sur les données publiques.
- 25 liens actifs au plus par marque et par type.
- Si l’organisation perd une offre qui inclut ces outils, ses liens cessent de répondre et ses rapports ne partent plus (sans être supprimés) ; chaque envoi sauté est noté dans l’historique.
- Le CSV neutralise les cellules texte qui ressembleraient à une formule (`=`, `+`, `-`, `@`).

## 3. Texte marketing

**FR** — Vos clients voient leur visibilité IA sans créer de compte. Partagez un tableau de bord en lecture seule à vos couleurs, envoyez le rapport PDF chaque mois sans y penser, et branchez les chiffres à Google Sheets ou Looker Studio. Nouvelle offre Agency : 25 marques, rapports en marque blanche et flux de données, 999 $ par mois. Et pour découvrir Mentazia, l’offre gratuite : une marque suivie sur ChatGPT chaque semaine, sans carte bancaire.

**EN** — Your clients see their AI visibility without creating an account. Share a read-only dashboard in your colors, send the PDF report every month on autopilot, and plug the figures into Google Sheets or Looker Studio. New Agency plan: 25 brands, white-label reports and data feeds, $999 a month. And to try Mentazia, the free plan: one brand tracked on ChatGPT every week, no credit card.

### Page tarifs (site vitrine, à reprendre à la main)

La grille du site lit `PLAN_KEYS` : la carte Agency y apparaîtra seule (5 cartes au lieu de 4), l’offre Free non. À ajuster dans `apps/web/src/marketing` :

- passer la grille à 5 colonnes et ajouter, sous la grille, un encart « Commencer gratuitement — 1 marque, ChatGPT, relevé hebdomadaire, sans carte bancaire » menant à l’inscription ;
- `feeds.ts` : la ligne « white-label reports » ne cite que Pro et Business (test `key === "pro" || key === "business"`) ; utiliser `AGENCY_TOOLS_PLANS` de `@workspace/config/plans` pour inclure Agency ;
- `seo.ts` : `highPrice` passe à 999 automatiquement ; envisager une offre à 0 $ dans les données structurées si Free y figure ;
- mentionner « Partage client, rapports automatiques et flux Looker Studio » dans les fonctionnalités Pro, Business et Agency, et la FAQ « Combien d’utilisateurs ? » (illimité dans les offres, plafond technique de 5 000 membres par organisation, voir plus haut).

## 4. Limites honnêtes

- Le tableau de bord partagé et le flux sont publics pour qui détient le lien : un client qui transfère l’e-mail transfère l’accès. D’où l’expiration facultative, le compteur d’ouvertures et la révocation.
- Les limites de débit et les caches sont en mémoire d’un seul processus web : avec plusieurs instances, chaque instance compte de son côté.
- Le compteur d’ouvertures compte les chargements de page (et les relectures de Google Sheets pour un flux), pas des personnes.
- Le rapport mensuel couvre les 30 jours qui précèdent l’envoi, pas le mois civil exact.
- Une erreur Resend est inscrite dans l’historique mais l’envoi n’est pas retenté automatiquement : il faut renvoyer un test ou attendre la période suivante.
- La part de voix et le sentiment du flux reprennent les définitions du tableau de bord (part de voix = mentions de la marque sur mentions de la marque et des concurrents suivis ; sentiment de 0 à 1, neutre et nuancé comptant pour moitié) ; une marque sans concurrent suivi a donc 100 % de part de voix les jours où elle est citée.
- Free : 10 prompts relevés une fois par semaine sur ChatGPT donnent une tendance, pas une mesure fine ; les nouveaux prompts sont tous relevés le premier jour. L’assistant de création de marque propose parfois plus de 10 prompts : l’enregistrement est alors refusé avec le message de limite de l’offre, et l’utilisateur doit en décocher. Plafonner les suggestions cochées au quota restant serait plus confortable (non fait ici).
- Les e-mails partent de l’adresse configurée dans `RESEND_FROM_EMAIL` ; seul le nom affiché est celui de l’agence (pas de domaine d’envoi propre à chaque agence).

Page Équipe : seuls les administrateurs de l’organisation voient le formulaire d’invitation et les boutons « Retirer » et « Annuler » ; les autres membres lisent la liste et un message l’explique. « Retirer » demande une confirmation avant d’agir. Sur une invitation ouverte avec le mauvais compte, « Changer de compte » ferme réellement la session puis renvoie à la connexion, et revient à l’invitation une fois connecté avec la bonne adresse. Un nouveau client reçoit une organisation nommée dans sa langue (« Organisation de Awa », « Awa's organization »).
