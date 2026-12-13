# Localisation des relevés IA (pays et langue par marque)

## 1. Pour le client

ChatGPT, Gemini, Google AI Overviews, AI Mode et Copilot ne donnent pas la même réponse à Abidjan, à Dakar et à Paris. Jusqu’ici, toutes les réponses étaient relevées comme par un internaute américain anglophone.

Désormais, chaque marque a un **pays** et une **langue** de relevé :

- Le choix couvre **230 pays et territoires** (tous ceux que Google Ads sait cibler, États-Unis compris) et **93 langues**. Chaque pays propose ses langues (Canada : français ou anglais ; Belgique : français, néerlandais, allemand ; Suisse : français, allemand, italien ; États-Unis : anglais ou espagnol ; Maroc : français ou arabe ; Inde : anglais, hindi et dix autres…), plus l’anglais et le français partout.
- Par défaut, ils sont déduits du site : un domaine national (.ci, .sn, .cm, .de, .com.br, .co.uk…) donne ce pays (les domaines nationaux utilisés comme génériques, .io, .ai, .co, .tv, .me, .ly…, ne donnent rien) ; sinon la France, quelle que soit la langue de l’interface de la personne qui consulte : ce qui est affiché est toujours ce qui est relevé. La langue par défaut est celle du pays. Une marque en .com qui vise les États-Unis choisit ce pays dans ses paramètres.
- À l’onboarding, la valeur déduite est proposée et modifiable avant l’analyse : les prompts suggérés en tiennent compte (ville principale, devise locale, langue).
- Dans **Paramètres → Marque**, la carte « Pays et langue des relevés IA » permet de changer ce réglage ou de revenir à la valeur déduite. Le pays se choisit dans une liste avec recherche (nom, code, ville ou devise), groupée par région, avec drapeau, ville principale, devise et, pour chaque pays, ce que donneront les plateformes suivies de la marque : « Localisé partout », « Partiellement : sans localisation sur Copilot » ou « Sans localisation ». Le même sélecteur sert à l’onboarding et aux positions Google/Bing. Elle montre, plateforme par plateforme, comment le pays est pris en compte, et signale les réponses des 14 derniers jours qu’un fournisseur n’a pas pu relever dans ce pays.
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
| SearchApi | Copilot (bing_copilot) | `market_code` parmi les 38 marchés Bing documentés (es-AR, en-AU, de-AT, nl-BE, fr-BE, pt-BR, en-CA, fr-CA, es-CL, da-DK, fi-FI, fr-FR, de-DE, zh-HK, en-IN, en-ID, it-IT, ja-JP, ko-KR, en-MY, es-MX, nl-NL, en-NZ, no-NO, zh-CN, pl-PL, en-PH, ru-RU, en-ZA, es-ES, sv-SE, fr-CH, de-CH, zh-TW, tr-TR, en-GB, en-US, es-US) | autre couple langue-pays (Afrique, Golfe…) : en-US, marqué |
| Bright Data | ChatGPT, Gemini, AI Mode (datasets) | `country` (+ `hl` pour AI Mode) | pays absent de la liste publiée du scraper (recopiée dans `providers/country-lists.ts`) : sans `country`, marqué |
| Bright Data | AI Overview (SERP API) | `gl` + `hl` dans l’URL Google | — |
| Oxylabs | ChatGPT, AI Mode, AI Overview | `geo_location` (nom de pays orthographié comme Oxylabs : « Côte dIvoire », « Korea », « Turkey », « Tanzania United Republic of »…, table dans `providers/country-lists.ts` ; Kosovo absent) | AI Mode documenté indisponible en France, Turquie, Chine, Iran, Corée du Nord, Syrie, Cuba : sans `geo_location`, marqué |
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

## Couverture mondiale

### Ce qui est couvert

- **230 pays et territoires** dans `packages/lib/src/markets-data.ts` : les 219 « pays » des géocibles Google Ads, moins 11 territoires inhabités ou presque (Antarctique, Terres australes, Géorgie du Sud, îles Heard, îles mineures des États-Unis, Christmas, Cocos, Norfolk, Pitcairn, Tokelau, Niue), plus les 22 territoires que Google classe comme « régions » mais qui sont de vrais marchés : Hong Kong, Macao, Taïwan, Porto Rico, Palestine, Kosovo, La Réunion, Mayotte, Guadeloupe, Martinique, Guyane, Bermudes, Groenland, îles Féroé, Gibraltar, Aruba, îles Caïmans, îles Vierges (britanniques et américaines), Anguilla, Montserrat, Turques-et-Caïques. Cuba, l’Iran, la Corée du Nord n’ont pas de géocible Google Ads.
- Pour chaque pays : code ISO 3166-1, noms FR et EN, géocible Google Ads (= `location_code` DataForSEO), langues (défaut puis autres), devise ISO 4217, ville principale (capitale économique), région (20 régions : Afrique de l’Ouest, Afrique centrale, Afrique du Nord, Afrique de l’Est, Afrique australe, Océan Indien, Europe de l’Ouest/du Nord/du Sud/de l’Est, Amérique du Nord, Mexique et Amérique centrale, Caraïbes, Amérique du Sud, Moyen-Orient, Caucase et Asie centrale, Asie du Sud, de l’Est, du Sud-Est, Océanie).
- **93 langues** (ISO 639-1), toutes acceptées par le paramètre `hl` de Google (liste de SearchApi). Une langue est acceptée pour un pays si le pays la propose, ou si c’est l’anglais ou le français.

### Sources des codes

- Géocibles : fichier officiel Google Ads `geotargets-2026-10-06.csv` (developers.google.com/google-ads/api/data/geotargets). Le bac à sable n’accède pas à developers.google.com : les codes ont été lus dans un miroir automatique de ce fichier (github.com/baileyherbert/geotargets, qui cite la source et la date) et recoupés avec une seconde copie indépendante (fichier Ad Manager du dépôt prebid/salesagent : 219 pays, 0 écart) et avec les 27 codes déjà utilisés. Tous suivent la règle de Google : 2000 + code numérique ISO.
- Langues Google (`hl`) : searchapi.io/docs/parameters/google/hl. Particularités appliquées : hébreu `iw`, chinois `zh-cn`/`zh-tw` (Taïwan, Hong Kong, Macao), portugais `pt-br`/`pt-pt`.
- DataForSEO `language_code` : liste documentée d’AI Mode (docs.dataforseo.com/v3/serp/google/ai_mode/languages, 43 langues, dont `pt-BR`, `zh-CN`, `zh-TW`, `he`) + `ca`, `sq` vus dans la doc ; volumes de mots-clés : les 51 langues Google Ads. Une autre langue est envoyée en anglais (le pays reste celui demandé).
- Bing : learn.microsoft.com/bing/search-apis/bing-web-search/reference/market-codes.
- Bright Data : github.com/brightdata/answer-engines-country-codes (ChatGPT, Gemini, AI Mode).
- Oxylabs : « List of supported geo_location values » (developers.oxylabs.io).
- Cloro et LLM Scraper DataForSEO : listes en direct, déjà mises en cache 24 h ; l’indicateur de couverture les réutilise.

### Indicateur de couverture

`packages/lib/src/providers/market-coverage.ts` calcule, pour chaque pays et chaque plateforme suivie par la marque, si le relevé sera localisé : réglage natif, consigne au modèle (API), ou rien. Pour Cloro et le LLM Scraper, la liste en direct tranche ; si elle ne peut pas être lue, la plateforme est comptée comme localisée (le relevé dira le contraire s’il le faut). SearchApi (ChatGPT, Gemini) et Olostep ne publient pas de liste : supposés localisés partout.

### API et MCP

- `aiCountry` : n’importe quel code de `CountryCode` (OpenAPI, 230 valeurs), majuscules ou minuscules en entrée.
- `aiLanguage` : n’importe quel code de `LanguageCode` (93 valeurs) ; envoyé avec un pays qui ne le propose pas → `400`. Seul, il est gardé, mais une langue que le pays ne propose pas cède la place à la langue du pays.
- L’outil MCP `get_brand` renvoie ces deux codes.

### Pages « villes » du site vitrine (non modifiées)

Pages existantes : Abidjan, Dakar, Douala, Casablanca, Tunis, Paris, Bruxelles, Montréal. Candidats naturels maintenant que ces pays sont couverts : Cotonou, Lomé, Ouagadougou, Bamako, Conakry, Libreville, Kinshasa, Brazzaville, Antananarivo, Alger, Genève, Luxembourg, Port-Louis (Maurice), Kigali, Lagos, Accra, Nairobi, Johannesburg, Londres, New York, Dubaï, et pour l’outre-mer Saint-Denis (La Réunion) et Pointe-à-Pitre.

## 3. Texte marketing

**FR** — 230 pays, 93 langues. Vos clients ne posent pas leurs questions depuis la Californie. Mentazia interroge ChatGPT, Gemini, Google AI Overviews, AI Mode et Copilot comme un internaute d’Abidjan, de Dakar, de Douala ou de Paris, dans sa langue. Vous voyez enfin ce que les IA répondent à **vos** clients, et chaque relevé garde son pays pour des comparaisons honnêtes dans le temps.

**EN** — 230 countries, 93 languages. Your customers aren’t asking from California. Mentazia asks ChatGPT, Gemini, Google AI Overviews, AI Mode and Copilot as a user in Abidjan, Dakar, Douala or Paris, in their language. You finally see what AI tells **your** customers, and every reading keeps its country for honest comparisons over time.

## 4. Limites honnêtes

- La localisation se fait au niveau du pays, pas de la ville.
- Copilot via SearchApi n’est localisable que dans les 38 couples langue-pays de Bing (ni l’Afrique hors Afrique du Sud, ni le Golfe, ni l’Afrique du Nord) : ailleurs, « sans localisation », et l’interface le signale.
- DataForSEO ne documente pas toutes les langues : estonien, letton, slovène, swahili, haoussa, etc. sont relevés en anglais sur AI Mode, AI Overview et les positions (le pays, lui, est respecté). Le portugais part en `pt-BR` même au Portugal ; si l’API organique le refusait, le relevé échouerait de façon visible.
- Le paramètre `hl` du scraper AI Mode de Bright Data n’a pas de liste publiée : on envoie le code Google (`pt-br`, `zh-tw`…).
- Les noms Oxylabs ont été vérifiés pour les cas qui diffèrent du nom anglais ; un nom refusé fera échouer le relevé (visible).
- La ville principale et les langues proposées sont des choix éditoriaux (capitale économique, langues officielles ou très répandues) ; certaines langues locales (wolof, lingala, kinyarwanda…) sont proposées mais les IA y répondent inégalement.
- Le sélecteur des positions Google/Bing n’affiche pas d’indicateur de couverture : Google couvre tous les pays ; la couverture Bing de DataForSEO n’est pas vérifiée à l’avance (un refus est affiché comme erreur partielle).
- Via Cloro et le LLM Scraper de DataForSEO, la couverture dépend de leurs listes du moment ; un pays retiré bascule en relevé US marqué « sans localisation ».
- Les listes de pays de Bright Data et la liste de noms d’Oxylabs sont recopiées depuis leur documentation : si elles changent, un relevé peut échouer (visible) plutôt que de basculer automatiquement.
- Olostep et SearchApi ne publient pas la liste des pays acceptés : le pays est envoyé tel quel, un refus fait échouer le relevé de façon visible.
- La langue n’a pas d’effet sur ChatGPT, Gemini et Copilot scrapés : ces produits répondent dans la langue de la question. Elle sert surtout aux surfaces Google (`hl`) et à la consigne neutre.
- Les tendances qui chevauchent un changement de pays mélangent deux marchés ; les colonnes `ai_country`/`ai_language` de chaque réponse permettent de les séparer, mais les graphiques ne filtrent pas encore par marché.
- Le choix de la France pour une marque sans domaine national suppose une marque francophone ; une marque anglophone en .com doit choisir son pays.
