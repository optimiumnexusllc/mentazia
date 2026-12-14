---

title: llms.txt : utile ou pas ? Ce que disent vraiment les données
metaTitle: llms.txt : utile ou pas ? Ce que disent les études
description: Le llms.txt aide-t-il à être cité par ChatGPT ou Google ? Ce que montrent les études Ahrefs et SE Ranking, la position de Google, et quand en créer un.
---

Le fichier llms.txt est souvent présenté comme « le robots.txt de l’IA », indispensable pour être cité par ChatGPT. La réalité est plus nuancée. Les études publiées en 2025 et 2026 ne trouvent aucun effet mesurable sur les citations, et Google dit ne pas l’utiliser. Voici ce que l’on sait, ce que l’on ne sait pas, et notre recommandation.

## En bref {#en-bref}

- llms.txt est une **proposition** de 2024, pas un standard adopté par les grands moteurs.
- Google indique que sa recherche ne l’utilise pas : en créer un ne nuit pas, mais n’aide pas.
- Sur environ 300 000 domaines, SE Ranking n’a trouvé **aucun lien** entre la présence du fichier et la fréquence des citations IA.
- Ahrefs a constaté que 97 % des fichiers llms.txt étudiés n’avaient reçu **aucune requête** en un mois.
- Il peut servir aux agents de programmation et aux sites de documentation. Pour une marque, c’est une tâche à faible priorité.

## Qu’est-ce que llms.txt ? {#definition}

Le [format llms.txt](https://llmstxt.org/) a été proposé par Jeremy Howard en septembre 2024. L’idée : placer à la racine du site un fichier en Markdown qui présente le site en quelques lignes et liste les pages les plus utiles, pour qu’un modèle de langage n’ait pas à parcourir des pages HTML encombrées. Le seul élément obligatoire est un titre de niveau 1 avec le nom du site ; viennent ensuite, en option, un résumé, des sections de liens commentés et une section « Optional » pour les contenus secondaires. Le [glossaire](/glossaire/llms-txt) en donne une définition courte.

Il ne faut pas le confondre avec robots.txt, qui autorise ou interdit l’accès des robots et que les robots respectent réellement. llms.txt ne bloque et n’autorise rien : c’est une suggestion de lecture.

## Ce que disent les études {#etudes}

^ Études publiées sur llms.txt

| Étude                                                       | Données                                | Résultat                                                                                                   |
| ----------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [SE Ranking](https://seranking.com/blog/llms-txt/)          | Environ 300 000 domaines               | Aucun lien mesurable entre llms.txt et les citations IA ; retirer cette variable améliorait même le modèle |
| [Ahrefs, juin 2026](https://ahrefs.com/blog/llmstxt-study/) | 137 210 domaines, requêtes de mai 2026 | Environ 28 % publient un fichier ; 97 % de ces fichiers n’ont reçu aucune requête dans le mois             |

### SE Ranking : pas d’effet sur les citations

SE Ranking a vérifié la présence du fichier sur près de 300 000 domaines, puis l’a comparée à la fréquence à laquelle ces domaines étaient cités dans des réponses d’IA. Environ 10 % des domaines en avaient un. Ni les tests de corrélation ni un modèle d’apprentissage automatique n’ont trouvé d’effet ; le modèle prédisait même mieux sans cette variable. [Search Engine Journal](https://www.searchenginejournal.com/llms-txt-shows-no-clear-effect-on-ai-citations-based-on-300k-domains/561542/) résume la conclusion de SE Ranking : pas d’effet direct sur la fréquence des citations, « du moins pas encore ».

### Ahrefs : des fichiers presque jamais lus

Ahrefs a observé les visites reçues par les fichiers llms.txt de 137 210 domaines suivis par son outil d’analyse. Ses principaux constats :

- 97 % des fichiers n’ont reçu aucune requête en mai 2026 ; tout le trafic mesuré s’est concentré sur environ 1 100 domaines.
- Parmi les robots qui ont lu ces fichiers, la majorité n’étaient pas des IA : surtout des outils d’audit SEO, des robots non identifiés et des robots d’exploration génériques. Les robots d’IA identifiés représentaient environ un cinquième des requêtes.
- Les robots d’IA n’ont jamais demandé un llms.txt inexistant : ils ne vont pas le chercher là où il n’est pas.

Ahrefs en conclut que le fichier a peu d’utilité pratique pour la visibilité dans la recherche IA aujourd’hui, avec une exception possible pour les agents de programmation.

> **Les limites de ces études.** Les clients d’Ahrefs sont plus techniques que la moyenne, la période observée n’est que d’un mois, et un robot qui télécharge un fichier ne prouve pas qu’il l’utilise. L’étude SE Ranking mesure une corrélation dans un modèle donné ; ses auteurs préviennent que le résultat dépend du contexte et pourrait vieillir vite. Les pratiques des moteurs évoluent : une adoption future reste possible.

## La position de Google {#google}

Google s’est exprimé clairement. Dans son [guide d’optimisation pour l’IA générative](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide), il range llms.txt parmi les fichiers dont la recherche n’a pas besoin : Google Search ne l’utilise pas, le créer ne nuit pas mais n’aide pas votre visibilité. À notre connaissance, ni OpenAI, ni Anthropic, ni Perplexity ne documentent d’usage du fichier dans leur documentation sur leurs robots.

## Faut-il en créer un ? {#recommandation}

Notre recommandation, au vu des données disponibles :

1. **Ce n’est pas une priorité.** Avant llms.txt, assurez-vous que les robots IA ne sont pas bloqués dans votre [robots.txt](/ressources/robots-ia-robots-txt) et que votre contenu est lisible sans JavaScript. Ces deux points ont un effet direct et documenté.
2. **Si vous avez une documentation technique ou une API**, un llms.txt peut aider les développeurs qui utilisent des assistants de programmation. C’est le cas d’usage le plus crédible aujourd’hui.
3. **Si vous en créez un**, gardez-le court, exact et à jour. Un fichier qui liste des pages supprimées ou des prix périmés fait plus de mal que de bien.
4. **N’attendez pas d’effet sur vos citations**, et ne payez pas un prestataire pour ce seul livrable.

Par transparence : Mentazia publie un fichier llms.txt. Il nous coûte quelques minutes à maintenir, puisqu’il est généré à partir des mêmes données que nos pages, mais nous n’en attendons aucun effet démontré sur les citations. L’[audit GEO gratuit](/audit) vérifie sa présence parmi d’autres points, mais ce contrôle pèse peu dans le score, loin derrière l’accès des robots IA et le contenu lisible sans JavaScript.

## Pourquoi l’idée séduit quand même {#pourquoi-seduit}

Le succès de llms.txt s’explique facilement. C’est un fichier simple, rapide à produire, qui donne le sentiment de « faire quelque chose pour l’IA ». Il répond à un vrai problème : les pages web modernes sont lourdes, pleines de menus, de scripts et de bannières, et un modèle qui doit les lire perd une partie de son attention sur ce bruit. Plusieurs extensions et outils de création de sites le génèrent automatiquement, ce qui explique sa diffusion rapide.

Mais un fichier n’a d’effet que si les moteurs le lisent et en tiennent compte. Or les assistants qui répondent en cherchant sur le web s’appuient d’abord sur leur index de recherche et sur les pages elles-mêmes, pas sur un fichier de présentation. Tant qu’un grand moteur n’annonce pas officiellement qu’il l’utilise, llms.txt reste un pari sans preuve.

## Ce qui a un effet documenté, à la place {#alternatives}

Si vous disposez d’une heure pour améliorer votre visibilité dans les IA, voici où elle sera mieux employée :

- **Ouvrir l’accès aux robots de réponse** (OAI-SearchBot, Claude-SearchBot, PerplexityBot) dans robots.txt. Les éditeurs documentent eux-mêmes qu’un blocage vous retire de leurs résultats.
- **Servir le contenu dans le HTML**, sans dépendre de JavaScript pour afficher le texte principal.
- **Soumettre votre sitemap** à Google et à Bing, et signaler vos nouvelles pages avec [IndexNow](/glossaire/indexnow).
- **Corriger les informations fausses** que les IA donnent sur vous, en les corrigeant à la source (site, fiches, annuaires).
- **Obtenir une mention** dans un média ou un comparatif que les IA citent sur votre secteur. Voir notre article sur les [mentions de marque](/ressources/mentions-de-marque-ia).

## Un exemple minimal {#exemple}

Pour une clinique à Abidjan, un fichier raisonnable tiendrait en quelques lignes : un titre avec le nom de la clinique, une phrase de résumé (spécialités, quartiers, langues parlées), puis une section « Pages principales » avec les liens vers les spécialités, les tarifs, la prise de rendez-vous et l’accès. Rien de plus. Voir aussi notre page pour le secteur de la [santé](/secteurs/sante).

## Questions fréquentes {#faq}

### llms.txt remplace-t-il robots.txt ?

Non. robots.txt contrôle l’accès des robots ; llms.txt ne bloque ni n’autorise rien. Les deux n’ont pas le même rôle.

### ChatGPT lit-il les fichiers llms.txt ?

Ahrefs a observé que GPTBot, le robot d’entraînement d’OpenAI, était le robot d’IA qui en téléchargeait le plus, mais rien ne montre que ces fichiers influencent les réponses de ChatGPT. À notre connaissance, OpenAI ne documente pas d’usage du fichier pour sa recherche.

### Et llms-full.txt ?

C’est une variante qui contient le texte complet du site. Elle n’est pas décrite dans la proposition d’origine, et les mêmes réserves s’appliquent.
