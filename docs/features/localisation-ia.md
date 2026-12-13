# Localisation des relevés IA (pays et langue par marque)

## 1. Pour le client

ChatGPT, Gemini, Google AI Overviews, AI Mode et Copilot ne donnent pas la même réponse à Abidjan, à Dakar et à Paris. Jusqu’ici, toutes les réponses étaient relevées comme par un internaute américain anglophone.

Désormais, chaque marque a un **pays** et une **langue** de relevé :

- Par défaut, ils sont déduits du site : un domaine national (.ci, .sn, .cm…) donne ce pays ; sinon la France, quelle que soit la langue de l’interface de la personne qui consulte : ce qui est affiché est toujours ce qui est relevé. La langue par défaut est celle du pays. Une marque en .com qui vise les États-Unis choisit ce pays dans ses paramètres.
- À l’onboarding, la valeur déduite est proposée et modifiable avant l’analyse : les prompts suggérés en tiennent compte (ville principale, devise locale, langue).
- Dans **Paramètres → Marque**, la carte « Pays et langue des relevés IA » permet de changer ce réglage ou de revenir à la valeur déduite. Elle montre, plateforme par plateforme, comment le pays est pris en compte, et signale les réponses des 14 derniers jours qu’un fournisseur n’a pas pu relever dans ce pays.
- Le tableau de bord affiche discrètement le marché courant (« Relevés IA : Côte d’Ivoire · Français »), avec un avertissement si certaines réponses ont été relevées sans localisation.
- Un changement s’applique aux prochains relevés. Chaque réponse enregistrée garde le pays et la langue dans lesquels elle a été relevée, et la façon dont le fournisseur les a pris en compte.

## 2. Pour l’opérateur

- Migration : `packages/lib/src/db/migrations/0042_ai_localisation.sql` (colonnes `brands.ai_country`, `brands.ai_language`, `prompt_runs.ai_country`, `prompt_runs.ai_language`, `prompt_runs.ai_localization`). Toutes nullables, sans backfill : les réponses antérieures restent à `NULL` (lues avant l’existence du réglage, donc en audience US par défaut).
- Aucune nouvelle variable d’environnement. Les fournisseurs utilisent leurs identifiants existants.
- Deux appels gratuits supplémentaires, mis en cache 24 h par processus worker : `GET https://api.cloro.dev/v1/countries?model=…` (Cloro) et `GET /v3/ai_optimization/{chat_gpt|gemini}/llm_scraper/locations` (DataForSEO). S’ils échouent, le pays est envoyé quand même et un refus éventuel du fournisseur fait échouer le relevé de façon visible (journal, Sentry, compteur d’échecs).
- Le worker journalise `Read without XX localization: …` pour chaque relevé fait sans localisation.
- Les marques existantes (colonne `ai_country` vide) passent du relevé US à la valeur déduite (domaine national, sinon France) dès le prochain cycle. Pour une marque anglophone en .com qui doit rester relevée aux États-Unis, choisir « États-Unis · English » dans ses paramètres (ou `PATCH /api/v1/brands/{id}` avec `aiCountry: "US", aiLanguage: "en"`).
- Les rapports prospects (worker de rapports) et le test IA express sont localisés seulement quand le site a un domaine national ; sinon ils restent comme avant.

### Paramètre envoyé, fournisseur par fournisseur

| Fournisseur | Surface | Paramètre | Si le pays n’est pas couvert |
| --- | --- | --- | --- |
| Cloro | ChatGPT, Gemini, Copilot (bing_aimode) | `country` (ISO) | `country: "US"`, relevé marqué « sans localisation » |
| Cloro | AI Mode, AI Overview (tâche GOOGLE) | `country` + `hl` | idem |
| DataForSEO | AI Mode (SERP), AI Overview (Organic SERP) | `location_code` (géocible Google Ads de `MARKETS`) + `language_code` | pays hors liste : US/en, marqué |
| DataForSEO | ChatGPT et Gemini (LLM Scraper) | `location_code` + `language_code`, après vérification dans la liste `…/llm_scraper/locations` | US/en, marqué |
| DataForSEO | LLM Responses ChatGPT (modèle épinglé) | `web_search_country_iso_code` si recherche web active et modèle autre que o1, o1-pro, o3-mini | consigne neutre dans `system_message` |
| DataForSEO | LLM Responses Perplexity | `web_search_country_iso_code` pour les modèles `sonar*` | consigne neutre |
| DataForSEO | LLM Responses Gemini | aucun paramètre documenté | consigne neutre |
| SearchApi | ChatGPT | `country` | — |
| SearchApi | Gemini | `gl` (la langue suit celle de la question) | — |
| SearchApi | AI Mode, AI Overview | `gl` + `hl` | — |
| SearchApi | Copilot (bing_copilot) | `market_code` (fr-FR, fr-BE, fr-CH, fr-CA, en-CA, en-GB, en-US, en-ZA) | Bing n’a pas de marché Afrique francophone : en-US, marqué |
| Bright Data | ChatGPT, Gemini, AI Mode (datasets) | `country` (+ `hl` pour AI Mode) | tous les pays de `MARKETS` figurent dans les listes publiées par Bright Data |
| Bright Data | AI Overview (SERP API) | `gl` + `hl` dans l’URL Google | — |
| Oxylabs | ChatGPT, AI Mode, AI Overview | `geo_location` (nom de pays orthographié comme Oxylabs : « Côte dIvoire », « Congo », « Congo the Democratic Republic of the ») | AI Mode documenté indisponible en France, Turquie, Chine, Iran, Corée du Nord, Syrie, Cuba : sans `geo_location`, marqué |
| Olostep | toutes | `country` du batch (+ `gl`/`hl` dans l’URL Google) | — |
| OpenAI API | recherche web | `user_location: { type: "approximate", country }` | sans recherche : consigne neutre (`system`) |
| Anthropic API | recherche web | `user_location` de l’outil `web_search` | sans recherche : consigne neutre (`system`) |
| Mistral API | toutes | aucun paramètre de lieu | consigne neutre (`instructions` / message `system`) |
| OpenRouter | modèles OpenAI, Anthropic, xAI avec recherche web | `user_location` de l’outil `openrouter:web_search` (seule la recherche native du modèle l’honore) | autres modèles (DeepSeek, Mistral, Perplexity…) : consigne neutre (message `system`) |

Sources : documentation officielle de chaque fournisseur, consultée en décembre 2026 (cloro.com/docs, docs.dataforseo.com, searchapi.io/docs, docs.brightdata.com et github.com/brightdata/answer-engines-country-codes, developers.oxylabs.io, docs.olostep.com, openrouter.ai/docs, SDK OpenAI et Anthropic).

### Consigne neutre pour les modèles interrogés par API

Quand un modèle n’a pas de paramètre de lieu (Mistral, DeepSeek et autres via OpenRouter, Gemini via LLM Responses, ou un modèle sans recherche web), on ajoute un message **système**, jamais dans la question :

> Context about the person asking, as their device reports it (not part of the question): approximate location Côte d’Ivoire (CI); interface language French.

Pourquoi : les applications grand public (ChatGPT, Claude.ai, Le Chat…) connaissent déjà la localisation approximative et la langue de l’utilisateur et les transmettent au modèle ; sans cette information, l’API répond « depuis nulle part », ce qui mesure une audience qui n’existe pas. La consigne ne nomme aucune marque, ne demande rien et ne change pas la question ; elle reste dans le message système, comme dans les applications. Quand le fournisseur a un vrai paramètre de lieu, on l’utilise seul, sans consigne. Chaque réponse enregistre la méthode (`native`, `instruction` ou `none`) pour qu’on puisse les distinguer.

### Tarifs

Aucun tarif n’a été modifié. Points à surveiller :

- Cloro : la documentation ne mentionne pas de surcoût par pays ; seul le ciblage par État américain (`state`) coûte +2 crédits, et nous ne l’utilisons pas.
- DataForSEO, Bright Data, Oxylabs, SearchApi, Olostep : aucun surcoût par pays documenté. DataForSEO renvoie le coût réel de chaque tâche (`cost`) : à surveiller sur les premiers relevés localisés.
- La consigne neutre ajoute environ 40 jetons d’entrée par appel API, négligeable.

## 3. Texte marketing

**FR** — Vos clients ne posent pas leurs questions depuis la Californie. Mentazia interroge ChatGPT, Gemini, Google AI Overviews, AI Mode et Copilot comme un internaute d’Abidjan, de Dakar, de Douala ou de Paris, dans sa langue. Vous voyez enfin ce que les IA répondent à **vos** clients, et chaque relevé garde son pays pour des comparaisons honnêtes dans le temps.

**EN** — Your customers aren’t asking from California. Mentazia asks ChatGPT, Gemini, Google AI Overviews, AI Mode and Copilot as a user in Abidjan, Dakar, Douala or Paris, in their language. You finally see what AI tells **your** customers, and every reading keeps its country for honest comparisons over time.

## 4. Limites honnêtes

- La localisation se fait au niveau du pays, pas de la ville.
- Copilot via SearchApi n’est pas localisable en Afrique francophone (Bing n’y a pas de marché) : ces relevés restent « sans localisation » et l’interface le signale.
- Via Cloro et le LLM Scraper de DataForSEO, la couverture dépend de leurs listes du moment ; un pays retiré bascule en relevé US marqué « sans localisation ».
- Les listes de pays de Bright Data et la liste de noms d’Oxylabs sont recopiées depuis leur documentation : si elles changent, un relevé peut échouer (visible) plutôt que de basculer automatiquement.
- Olostep et SearchApi ne publient pas la liste des pays acceptés : le pays est envoyé tel quel, un refus fait échouer le relevé de façon visible.
- La langue n’a pas d’effet sur ChatGPT, Gemini et Copilot scrapés : ces produits répondent dans la langue de la question. Elle sert surtout aux surfaces Google (`hl`) et à la consigne neutre.
- Les tendances qui chevauchent un changement de pays mélangent deux marchés ; les colonnes `ai_country`/`ai_language` de chaque réponse permettent de les séparer, mais les graphiques ne filtrent pas encore par marché.
- Le choix de la France pour une marque sans domaine national suppose une marque francophone ; une marque anglophone en .com doit choisir son pays.
