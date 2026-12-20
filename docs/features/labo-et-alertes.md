# Laboratoire, prévisions et alertes

## 1. Ce que fait la fonctionnalité (pour le client)

Une nouvelle page **Laboratoire** dans le menu de la marque, en quatre onglets, et un encart **À surveiller** sur la vue d’ensemble.

- **À surveiller** (vue d’ensemble) :
  - la **prévision à 30 jours** de votre visibilité et de votre part de voix, avec une bande qui contient 80 % des valeurs attendues ;
  - les **anomalies** : chute ou hausse inhabituelle par modèle (ChatGPT, Gemini…), par question ou par concurrent, et les journées hors norme ;
  - **ce qui a changé** cette semaine : nouveau site cité par les IA, concurrent qui passe devant vous, question perdue ou gagnée.
  Chaque ligne dit pourquoi, avec les chiffres (« 20 % contre 60 % les 4 semaines d’avant, sur 40 réponses »). Les questions qui nomment déjà votre marque sont exclues, comme dans le bilan hebdomadaire.
- **Test de contenu** (« laboratoire de citation ») : avant de publier, collez une page (ou choisissez un brouillon de l’onglet Contenus), choisissez jusqu’à 5 questions suivies ou libres, et éventuellement la version actuelle de la page (lue sur votre site) pour comparer avant/après. Mentazia donne au modèle, comme s’il venait de faire sa recherche, votre page et les pages que les IA citent vraiment aujourd’hui pour la question, puis lui pose la question, plusieurs fois (1 à 5 essais, résultats mélangés à chaque fois). Vous voyez, par modèle : la part d’essais où votre page est citée, où la marque est nommée, où elle est recommandée, sa position, les formulations obtenues, la source que le modèle a préférée, et une explication avec des modifications concrètes à apporter.
  **C’est une simulation**, affichée comme telle : les vrais moteurs choisissent eux-mêmes leurs résultats.
- **Personas et conversations** : créez des profils (« dirigeant de PME à Abidjan », « étudiant », « acheteur pressé ») et, pour chaque question suivie, choisissez jusqu’à 3 profils et 3 relances (« et pour une petite entreprise ? »). À chaque relevé (au plus une fois par jour et par question), la question est aussi posée en tant que chaque profil, puis continuée avec les relances dans la même conversation. Résultats par profil et par tour : la marque est-elle citée, à quelle position, avec quelle phrase. Ces réponses sont gardées à part : elles ne changent pas vos chiffres de visibilité.
- **Communautés** : les fils Reddit/Quora/forums, vidéos YouTube/TikTok, pages d’avis et publications sociales que les IA citent en répondant à vos questions (60 jours). Pour chacun : nombre de citations, s’il vous nomme ou fait un lien vers vous, les concurrents qu’il nomme, comment les réponses des IA qui le citent parlent de vous, et une **action suggérée** (répondre dans le fil, publier une vidéo, demander des avis, répondre aux critiques…). Mentazia ne publie jamais rien à votre place.
- **Alertes** (administrateurs de l’organisation) : canaux e-mail, **Slack**, **Microsoft Teams** et **webhook** signé ; règles « chute de visibilité de plus de X points », « concurrent qui passe devant », « nouvelle erreur d’exactitude », « nouvelle source citée », « anomalie ». Vérifiées chaque heure ; un même constat n’est jamais envoyé deux fois au même canal ; une règle n’écrit à un canal qu’une fois par intervalle choisi (24 h par défaut), en regroupant ses constats dans un seul message. Bouton « Tester » par canal et journal des envois.

Le test de contenu consomme des **appels** sur un quota mensuel par offre, dix fois le nombre de rédactions de l’onglet Contenus : Gratuit 20, Starter 50, Basic 150, Pro 400, Business 1 000 (sur mesure : comme Business), Agence 3 000. Un test coûte `questions × (modèles × essais × 2 si comparaison avant/après + 1)` appels ; le coût est affiché avant de lancer, et un test qui échoue est rendu. Hors Mentazia Cloud, pas de limite.

## 2. Pour l’opérateur

### Variables d’environnement

Aucune nouvelle variable.

| Variable | Rôle |
| --- | --- |
| `SCRAPE_TARGETS` | Les cibles **API** (`openai-api`, `anthropic-api`, `mistral-api`, `openrouter`) servent aux conversations et au laboratoire (3 modèles au plus). Les cibles « grand public » (Cloro, SearchAPI, Bright Data, Oxylabs, Olostep, DataForSEO) ne tiennent pas de conversation : l’interface les liste comme non prises en charge. `stub:stub` fonctionne sans réseau. |
| `ONBOARDING_LLM_TARGET` / clés directes | Le modèle qui rédige l’explication du test (même fournisseur que l’onboarding). Sans modèle « live », une explication chiffrée est produite sans appel. |
| `TYPESAFE_API_KEY` / `OPENROUTER_API_KEY` | Jev juge mention, position et sentiment des conversations et des essais, comme pour les relevés. |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Canaux e-mail des alertes (les autres canaux fonctionnent sans). |
| `BETTER_AUTH_SECRET` | Chiffre les adresses de webhook et les clés de signature (secret box). Le changer rend les canaux à ressaisir. |
| `APP_URL` | Liens « Ouvrir dans Mentazia » des alertes. |

### Étapes

1. Appliquer la migration `0045_lab` (tables `lab_personas`, `prompt_conversations`, `conversation_runs`, `lab_tests`, `lab_usage`, `alert_channels`, `alert_rules`, `alert_events`, `community_snapshots`). Elle ne contient pas la table `geo_kit_assets` (fonctionnalité Kit).
2. Redémarrer le worker : il crée les files `lab-simulation` (tests du laboratoire) et `lab-alerts` (planifiée chaque heure à :17), et ajoute les conversations à la fin de chaque cycle de relevé.
3. Teams : dans le canal, Workflows → « Envoyer des alertes webhook à un canal » (ou « Post to a channel when a webhook request is received »), copier l’URL du déclencheur. Le message envoyé est une carte adaptative 1.4 dans `{"type":"message","attachments":[…]}`.
4. Slack : créer une application avec « Incoming Webhooks », choisir le canal et copier l’URL `https://hooks.slack.com/services/…`.
5. Webhook générique : la clé de signature n’est affichée qu’une fois. Le destinataire vérifie `x-mentazia-signature` = `sha256=` + HMAC-SHA256(clé, `x-mentazia-timestamp` + `.` + corps brut), en temps constant, et refuse un horodatage de plus de 5 minutes.

### Méthodes (pour répondre aux questions des clients)

- Prévision : lissage exponentiel de Holt à tendance amortie (ETS(A,Ad,N)), poids choisis sur une grille par erreur de prévision à un jour ; intervalle à 80 % par la formule de variance de Hyndman & Athanasopoulos ; jours sans relevé interpolés ; 14 jours d’historique minimum ; valeurs bornées entre 0 et 100 %.
- Anomalies : 7 derniers jours contre les 28 précédents, test z de deux proportions ; signalé seulement si l’écart dépasse 15 points **et** |z| ≥ 2,5 (« important » à 4), avec au moins 5 réponses récentes et 10 de référence. Journées hors norme : score z robuste (médiane et MAD) sur les 14 jours précédents, seuil 3,5.

## 3. Texte marketing

**FR** — Ne publiez plus à l’aveugle. Le Laboratoire Mentazia teste votre page face aux sources que ChatGPT, Gemini et Claude citent déjà, avant sa mise en ligne, et vous dit ce qui ferait pencher la réponse en votre faveur. Suivez vos questions comme vos clients les posent — dirigeant pressé, étudiant, acheteur — jusqu’à la relance. Prévisions à 30 jours, anomalies expliquées, alertes sur Slack, Teams, e-mail ou webhook : vous savez avant vos concurrents.

**EN** — Stop publishing blind. Mentazia’s Lab tests your page against the sources ChatGPT, Gemini and Claude already cite, before it goes live, and tells you what would tip the answer your way. Follow your questions the way your customers ask them — busy owner, student, buyer — down to the follow-up. 30-day forecasts, explained anomalies, alerts on Slack, Teams, e-mail or webhook: you know before your competitors do.

## 4. Limites honnêtes

- Le laboratoire **simule** la recherche : il ne reproduit ni le classement des vrais moteurs, ni leur choix des pages, ni leurs mises à jour. Les pages concurrentes sont lues telles quelles (tronquées à 2 500 caractères) ; une page qui bloque les robots ou demande du JavaScript n’est pas lue. Sans citation relevée pour une question, le modèle n’a que votre page.
- Les modèles utilisés sont ceux configurés en API, pas les interfaces grand public (ChatGPT web, AI Overviews…), qui ne se pilotent pas ainsi.
- Les conversations ne tournent que sur les modèles API, et jamais sur une cible premium avec recherche web (vendue comme une réponse par jour) ; Mistral répond aux relances sans recherche web. Elles coûtent un appel par tour : 3 profils × 4 tours × modèles par question et par jour au plus. Ces appels sont pris sur le même quota mensuel que le test de contenu : une conversation qui ne tient plus dans le quota du mois n’est pas lancée (elle reprend le mois suivant), et une offre sans quota Lab (ou sans offre active) ne peut pas enregistrer de profils ni de relances.
- Les prévisions extrapolent le passé : un changement de modèle chez un fournisseur, un nouveau contenu ou un concurrent peuvent les rendre fausses du jour au lendemain. La bande donne l’incertitude statistique, pas celle de ces ruptures.
- Les anomalies demandent assez de réponses : une question relevée une fois par semaine ne déclenche presque jamais d’alerte.
- Communautés : Reddit et certains forums refusent souvent la lecture automatique (« page illisible ») ; le sentiment indiqué est celui des réponses des IA qui citent la page, pas celui du fil lui-même.
- Webhooks : seules les URL https publiques sont acceptées ; les redirections sont refusées. Slack n’accepte que les webhooks entrants classiques (`/services/`), pas les déclencheurs de workflow Slack.
