# Exactitude : repérer les informations fausses que les IA donnent sur une marque

## 1. Ce que ça fait pour le client

- **Fiche de référence** (onglet « Faits de référence » de la page **Exactitude**) : le client y note les informations exactes sur sa marque : nom légal, date de création, siège et adresses, téléphone, site, dirigeants, produits ou services phares, prix publics, zones desservies, horaires, chiffres clés, certifications, et tout autre fait (intitulé + valeur). Chaque fait a une valeur, un justificatif facultatif (lien ou note), une date de mise à jour et une importance (critique, importante, secondaire).
- **Pré-remplissage** : le bouton « Proposer depuis mon site » lit le site de la marque (même lecture que l'onboarding) et propose des faits. Le client coche ceux qu'il garde, peut les corriger, puis enregistre. Rien n'est enregistré sans son accord. Le bouton demande une offre active, et chaque marque a droit à 10 propositions par jour (compteur en base, partagé entre instances, remis à zéro à minuit UTC). L'extrait du site envoyé au modèle est borné à 200 lignes et 20 000 caractères.
- **Vérification automatique** : après chaque relevé, chaque réponse d'IA qui cite la marque est comparée à la fiche par un appel LLM structuré. Chaque affirmation est classée « conforme », « contredite » ou « non vérifiable », avec l'extrait exact de la réponse, le fait concerné, la valeur attendue, l'IA, la date et les sources citées dans la réponse. Une affirmation n'est « contredite » que si le modèle est sûr de lui, que l'extrait se retrouve mot pour mot dans la réponse et qu'elle porte sur un fait de la fiche ; sinon elle reste « non vérifiable ».
- **Erreurs suivies** : les contradictions identiques (même fait, même valeur fausse, écrite de n'importe quelle façon : « +225 07-00 » et « +22507 00 » sont la même) sont regroupées en une erreur, avec statut (nouvelle, en correction, corrigée, ignorée, faux positif), première et dernière apparition, nombre de réponses, IA concernées et **sources probables** (les domaines les plus cités par les réponses fautives, chacun compté une fois par réponse). Une erreur ouverte passe d'elle-même à « corrigée » après **3 jours de relevés** sans réapparition (voir ci-dessous) ; si elle revient, elle repasse à « nouvelle ».
- **Page Exactitude** (barre latérale, sous Sentiment) : taux d'exactitude sur 30 jours au total et par IA, erreurs ouvertes de la plus grave à la moins grave (importance du fait, puis fréquence, puis récence), détail avec extraits, questions posées et sources, changement de statut, et liste repliable des erreurs closes.
- **Bilan hebdomadaire** : les erreurs apparues dans la semaine et toujours ouvertes sont listées dans l'e-mail du lundi (jusqu'à 3 par marque), avec un lien vers la page. Elles peuvent aussi donner l'objet de l'e-mail quand aucune baisse de visibilité n'est à signaler.
- **Accompagnement GEO** : les erreurs ouvertes entrent dans le plan proposé. Un livrable « correction » est proposé par source probable (jusqu'à 3), juste après les correctifs techniques : demander la correction au site le plus cité, mettre à jour sa propre page quand c'est son site qui est en cause, ou publier la bonne valeur partout quand les réponses ne citent aucune source.
- **API et MCP** : `GET /api/v1/brands/{brandId}/accuracy-errors` (portée `read`) et l'outil MCP `get_accuracy_errors` renvoient les erreurs ouvertes, le taux d'exactitude sur 30 jours et le nombre de réponses vérifiées.

### Règles de coût (constantes dans `packages/lib/src/facts/catalog.ts`)

| Constante | Valeur | Rôle |
| --- | --- | --- |
| `DAILY_CHECK_LIMIT` | 250 | Réponses vérifiées au plus par marque et par jour UTC (un appel LLM chacune). Au-delà, les réponses du jour ne sont pas vérifiées. Le budget est réservé sous verrou par marque (table `fact_check_budget`) avant les appels, pour que deux vérifications en parallèle ne le dépassent pas. |
| `FIXED_AFTER_CLEAN_DAYS` | 3 | Jours de relevés (UTC) sans réapparition avant le passage automatique à « corrigée ». Un jour ne compte que si la même IA a répondu à la même question que celle où l'erreur a été vue (colonne `accuracy_errors.seen_in`, « prompt|modèle »), que la réponse a été vérifiée ce jour-là, après le jour de la dernière apparition. |
| `RECENT_RUN_DAYS` | 3 | Seules les réponses de moins de 3 jours sont vérifiées : un retraitement de l'historique ne coûte rien. |
| `MAX_ANSWER_CHARS` | 12 000 | Texte de réponse envoyé au vérificateur au plus. |

Une réponse n'est vérifiée qu'une fois (clé primaire `fact_checks.run_id`), seulement si elle cite la marque, et jamais quand la fiche est vide.

## 2. Pour l'opérateur

- **Aucune nouvelle variable d'environnement.** La vérification et le pré-remplissage utilisent le fournisseur LLM « direct » déjà exigé pour l'onboarding (`ONBOARDING_LLM_TARGET`, sinon `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `OPENROUTER_API_KEY` / `MISTRAL_API_KEY`), sans recherche web. Avec `ONBOARDING_LLM_TARGET=stub:stub`, un vérificateur déterministe sans réseau est utilisé (pour les tests et le développement), et le pré-remplissage ne propose rien.
- **Migration** : `packages/lib/src/db/migrations/0042_brand_accuracy.sql` (tables `brand_facts`, `fact_checks`, `accuracy_errors`, `accuracy_error_occurrences`), à renuméroter à l'intégration puis à appliquer comme d'habitude.
- **Worker** : nouvelle file pg-boss `verify-facts` (créée au démarrage, 2 tâches en parallèle par worker). Elle est alimentée par `derive-runs` pour les réponses jugées pour la première fois qui citent la marque, et par l'enregistrement de la fiche (rattrapage des réponses des 3 derniers jours).
- **Coût** : au plus `DAILY_CHECK_LIMIT` appels LLM par marque et par jour, en pratique le nombre de réponses du jour qui citent la marque. Le pré-remplissage est limité à un essai toutes les 2 minutes par marque.

## 3. Texte marketing

**FR** : Les IA se trompent parfois sur vous : mauvais numéro, ancien prix, mauvaise adresse, dirigeant qui n'est plus là. Mentazia compare chaque réponse qui vous cite à votre fiche officielle, vous signale les erreurs, vous montre d'où elles viennent et vérifie qu'elles disparaissent.

**EN** : AI sometimes gets you wrong: an old phone number, a past price, the wrong address, a former CEO. Mentazia checks every answer that mentions you against your official fact sheet, flags the errors, shows where they come from and confirms when they're gone.

## 4. Limites honnêtes

- Le vérificateur est un LLM : il peut manquer une erreur, ou en signaler une à tort. Les garde-fous (confiance élevée, extrait retrouvé dans la réponse, fait de la fiche) réduisent les faux positifs ; le statut « faux positif » permet au client de les écarter.
- Seul ce qui figure dans la fiche peut être contredit. Une information fausse sur un sujet absent de la fiche reste « non vérifiable ».
- Le regroupement se fait sur la valeur fausse normalisée : deux formulations très différentes d'une même erreur (« Plateau » et « quartier du Plateau ») peuvent donner deux erreurs.
- Les « sources probables » sont les domaines cités dans les réponses fautives ; une IA qui répond de mémoire n'en cite aucun, et un site cité n'est pas forcément celui d'où vient l'erreur.
- Le passage automatique à « corrigée » suppose que les mêmes IA continuent de parler de la marque : une IA qui cesse d'être interrogée ne fait jamais avancer le compteur.
- Le plafond quotidien peut laisser des réponses sans vérification pour les très grosses marques ; elles ne sont pas rattrapées ensuite.
- Les réponses antérieures à la mise en service (plus de 3 jours) ne sont pas vérifiées.
