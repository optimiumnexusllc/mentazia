# Demande IA

## 1. Ce que fait la fonctionnalité (pour le client)

Une page **Demande IA** (section Mesurer) répond à trois questions : que demande mon marché aux IA, en quel volume, et où mes concurrents prennent-ils la place ?

- **Sujets** : Mentazia regroupe vos prompts suivis, vos mots-clés et les questions réellement posées (Search Console, Bing, « Autres questions posées » de Google, recherches lancées par les IA) en sujets. Pour chacun :
  - **prompts IA par mois (estimation)** : une valeur centrale, une fourchette (low – high) et un niveau de confiance (élevée, moyenne, faible), avec un petit graphique de la fourchette sur une échelle commune ;
  - le détail par **type de prompt** (recommandation, comparaison, prix, avis, achat, proximité, comment faire, définition, service client) ;
  - la **tendance** sur 12 mois (hausse, baisse, stable) et les mois de pic possibles ;
  - la **part de voix** de la marque dans les réponses IA suivies sur 30 jours, et le concurrent qui domine ; un filtre montre seulement les sujets dominés par un concurrent ;
  - les sources exactes de l’estimation (volume de chaque source, mots-clés mesurés, ratio de conversion utilisé).
- **Prompts à suivre** : des questions que vous ne suivez pas encore, trouvées dans vos requêtes Search Console (requêtes en forme de question des 90 derniers jours) et Bing, les « Autres questions posées » et suggestions de Google, les questions où les AI Overviews de Google citent vos concurrents et pas vous, des reformulations de vos sujets en langage naturel par un modèle, et des comparaisons avec vos concurrents. Chacune a son **étape du parcours** (découverte, comparaison, décision, après-achat), son **intention** (s’informer, comparer, acheter, trouver la marque, aide après l’achat), sa demande estimée et une **priorité sur 100** (volume estimé × intention d’achat × écart de visibilité × facilité, détail au survol). Filtres par étape, intention, source et texte. **Suivre** l’ajoute à vos prompts en un clic, dans la limite de votre offre ; **Écarter** la retire pour de bon.
- **Google AI Overviews et AI Mode** : pour vos mots-clés suivis (Référencement › Positions), si Google affiche un AI Overview, s’il vous cite, quelles sources il cite (et quels concurrents), les sources les plus citées sur l’ensemble ; et la même chose pour **AI Mode**, vérifié chaque mois pour vos 20 premiers mots-clés.
- **Méthode et sources** : badge « Estimation » partout, explication en clair, sources réellement utilisées au dernier calcul, budget de données du mois, bouton « Mesurer maintenant » (une fois par heure).

Mise à jour automatique : sujets et volumes une fois par mois, prompts proposés une fois par semaine.

### Méthode (texte lisible par un client)

Aucune IA ne publie le nombre de questions qu’elle reçoit. Les chiffres de cette page sont donc des **estimations**, jamais des mesures.

1. **Les sources.** Pour chaque sujet, Mentazia rassemble jusqu’à cinq lectures pour votre pays et votre langue : le volume IA estimé par DataForSEO (calculé à partir des questions auxquelles répondent les AI Overviews de Google), les questions des AI Overviews et leur volume (LLM Mentions), le nombre de recherches Google (Google Ads), et vos impressions réelles dans Search Console et Bing.
2. **La conversion.** Les recherches Google ne sont pas des questions aux IA. Pour passer de l’un à l’autre, Mentazia calcule le rapport entre volume IA et volume Google sur les mots-clés de votre marché qui ont les deux (médiane, au moins 3 mots-clés). Sans assez de mots-clés, il prend 0,1 par défaut, avec une grande incertitude. Vos impressions Search Console et Bing ne servent que lorsqu’elles dépassent le volume Google connu (marché ou longue traîne mal couverts) : elles comptent alors comme un minimum de recherches.
3. **La combinaison.** Chaque source a sa marge d’erreur (la plus faible pour le volume IA direct, la plus forte pour les impressions). Les lectures de recherches (Google, Search Console, Bing) sont d’abord moyennées entre elles, puis converties une seule fois avec le ratio : l’incertitude du ratio, commune à toutes, compte donc une fois et ne se réduit pas en ajoutant des sources de recherche. Le résultat est ensuite moyenné avec les sources IA directes, sur une échelle logarithmique, les plus sûres pesant le plus. Sans source IA directe et sans ratio calibré, la confiance reste faible.
4. **La fourchette.** Elle contient la vraie valeur 8 fois sur 10 si le modèle est juste. La confiance est *élevée* quand une source IA directe existe et que la fourchette est étroite, *moyenne* quand elle reste raisonnable, *faible* sinon. Les chiffres sont arrondis à deux chiffres significatifs.
5. **Les sujets.** Les questions sont regroupées par mots en commun, les mots rares comptant plus que les mots courants (pas de modèle opaque : le même texte donne toujours le même sujet). Dans un sujet, le mot-clé le plus fort compte en entier et les autres à moitié, car ils se recoupent.
6. **La priorité d’un prompt.** Quatre facteurs entre 0,1 et 1 : volume estimé (relatif au plus fort de la liste), intention (acheter 1 ; comparer 0,9 ; s’informer 0,55 ; aide 0,45 ; trouver la marque 0,4), écart de visibilité (1 − votre part des réponses sur le sujet, + 0,15 si un concurrent y est cité) et facilité (vous êtes déjà visible, question précise, peu de concurrents). La priorité est leur moyenne géométrique sur 100.

## 2. Pour l’opérateur

### Variables d’environnement

| Variable | Rôle |
| --- | --- |
| `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` | Volumes, suggestions, LLM Mentions, AI Mode (compte déjà utilisé par Référencement et Contenus). Sans elles : **mode réduit**, la page l’indique (« Mode réduit ») et les estimations reposent sur Search Console, Bing et les réponses suivies. |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Déjà utilisée par Référencement. Permet de lire en direct les requêtes en forme de question de Search Console (90 jours, filtre RE2) ; sinon, les 50 requêtes du dernier relevé. |
| `OPENAI_API_KEY` / … ou `ONBOARDING_LLM_TARGET` | Reformulations naturelles des sujets et des requêtes. Sans modèle, des gabarits fixes (français et anglais seulement). |
| `DEMAND_MONTHLY_BUDGET_USD` | Hors Mentazia Cloud (pas d’offre) : budget DataForSEO par marque et par mois. Défaut 5 ; 0 coupe tout appel payant. |

Sur Mentazia Cloud, le budget vient de l’offre (`DEMAND_BUDGET_USD_PER_MONTH` dans `packages/config/src/plans.ts`) : Starter 0,50 $, Basic 1 $, Pro 3 $, Business 6 $, Agency 6 $, sur mesure comme Business, gratuit 0 (aucun appel payant : seuls le cache partagé, Search Console et Bing servent).

### Points d’accès DataForSEO et coût

| Usage | Point d’accès | Prix retenu pour le budget |
| --- | --- | --- |
| Volume IA | `POST /v3/ai_optimization/ai_keyword_data/keywords_search_volume/live` | 0,01 $ / tâche + 0,0001 $ / mot-clé (cache partagé `keyword_volumes`, 28 jours) |
| Volume Google | `POST /v3/keywords_data/google_ads/search_volume/live` | 0,09 $ / tâche (1 000 mots-clés) |
| Questions des AI Overviews | `POST /v3/ai_optimization/llm_mentions/search_mentions/live` (`platform: google`, `order_by: ai_search_volume,desc`, `limit: 100`) | 0,02 $ + 0,00003 $ / ligne |
| Suggestions Google | `POST /v3/serp/google/autocomplete/live/advanced` | 0,002 $ |
| AI Mode | `POST /v3/serp/google/ai_mode/live/advanced` | 0,004 $ |
| AI Overview, « Autres questions posées » | lus sur `serp/google/organic/live/advanced` **déjà payé** par la vérification des positions (`ranks-sync.ts`) | 0 $ |

Les relevés de positions et de liens (Moteurs de recherche), manuels ou hebdomadaires, sont pris sur ce même budget. Chaque appel payant est **réservé** sur le budget de la marque et du mois (table `demand_budget`, verrou consultatif) avant d’être fait ; un appel que DataForSEO refuse rend sa part, mais pas un appel coupé (délai, réseau), qui a pu être facturé ; une réponse payée reste utilisée même si son écriture en cache échoue ; réservations et remboursements passent sous le même verrou ; pour les volumes, la réservation est le maximum possible puis ramenée au coût réel. Les réponses qui ne dépendent pas de la marque (suggestions, LLM Mentions, AI Mode) sont en cache 28 jours dans `demand_api_cache`, partagé entre marques. Ordre de grandeur pour une marque de 50 prompts et 20 mots-clés : 0,10 à 0,30 $ le premier mois, moins ensuite (cache). Budget atteint : les volumes déjà en cache sont utilisés (même anciens) et la page l’indique.

Les prix sont ceux affichés par DataForSEO en décembre 2026 (le volume IA double le 13 janvier 2027, voir `content/volumes.ts`). LLM Mentions demande un dépôt mensuel minimum de 100 $ côté DataForSEO ; sans ce produit, l’appel est refusé (`access`) et la page continue sans lui.

### Worker

File `demand-refresh`, planifiée chaque jour à 05:13 UTC (après les positions de 02:23) : pour chaque marque active avec au moins un prompt actif, les sujets si le dernier calcul a plus de 28 jours (puis AI Mode), la recherche de prompts si elle a plus de 7 jours. Idempotent : sujets indexés par clé stable, prompts proposés par clé de question, prompts ajoutés ou écartés jamais touchés. « Mesurer maintenant » envoie un job pour la marque (une fois par heure, `singletonKey`).

### Tables (migration `0047_demand_ai`)

`demand_topics`, `demand_prompts`, `demand_serp_features`, `demand_budget`, `demand_api_cache`, `brand_demand_state` (toutes en RLS, cascade sur `brands`).

### API publique

`GET /api/v1/brands/{brandId}/demand` (portée `read`, documenté dans l’OpenAPI, tag « Demand ») : marché, mode, dates, notes, sujets avec estimation (low/mid/high, confiance, sources, ratio), tendance, part de voix, prompts proposés avec facteurs de priorité, et AI Overviews / AI Mode par mot-clé. Lecture seule : rafraîchir dépense le budget.

## 3. Texte marketing

**FR** — Sachez ce que votre marché demande vraiment aux IA. Mentazia regroupe les questions de vos clients en sujets, estime combien de fois elles sont posées chaque mois dans votre pays (avec une fourchette honnête et ses sources), montre où vos concurrents dominent les réponses et les AI Overviews de Google, et vous propose les prompts à suivre en priorité. Un clic, et ils sont suivis.

**EN** — Know what your market really asks AI. Mentazia groups your customers’ questions into topics, estimates how often they are asked each month in your country (with an honest range and its sources), shows where competitors dominate AI answers and Google’s AI Overviews, and proposes the prompts to track first. One click, and they’re tracked.

## 4. Limites honnêtes

- **Aucun chiffre n’est une mesure.** Les volumes IA de DataForSEO sont eux-mêmes un modèle (extrapolé des AI Overviews de Google), et le ratio recherches → prompts est une hypothèse. La fourchette « 8 fois sur 10 » suppose que les marges d’erreur retenues par source sont justes ; elles sont fixées à la main, pas calibrées sur des volumes réels de ChatGPT (qui n’existent pas publiquement).
- Les petits marchés (beaucoup de pays d’Afrique francophone) sont souvent mal couverts par DataForSEO : fourchettes larges ou « Pas assez de données ». Search Console ne voit que les recherches où le site est apparu.
- LLM Mentions ne couvre que Google (AI Overviews) hors États-Unis ; la plateforme ChatGPT n’y est disponible qu’en anglais pour les États-Unis et n’est pas utilisée. Quand plusieurs domaines concurrents sont passés en une seule tâche, la documentation ne précise pas s’ils sont combinés en « ou » ou en « et » : la liste peut être plus courte que prévu.
- Le regroupement est lexical (pas d’embeddings, aucun fournisseur n’est configuré dans le dépôt) : deux formulations sans mot commun (« prêt immobilier » / « crédit maison ») restent dans deux sujets. Le libellé d’un sujet est sa question la plus forte, pas un titre rédigé.
- Intention et étape du parcours sont déduites par règles (français et anglais) : approximatives pour d’autres langues ou des tournures inhabituelles.
- La saisonnalité est signalée comme « pics possibles » : 12 mois d’historique ne suffisent pas à la confirmer.
- AI Mode est limité à 20 mots-clés par marque et par mois ; l’AI Overview n’est relu qu’au rythme de la vérification des positions (hebdomadaire).
- La part de voix n’existe que pour les sujets qui contiennent au moins un prompt suivi.
