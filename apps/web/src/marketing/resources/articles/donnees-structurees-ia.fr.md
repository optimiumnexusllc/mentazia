---

title: Données structurées et IA : ce que les études montrent vraiment
metaTitle: Données structurées (schema.org) et IA : ça aide ou pas ?
description: Le balisage schema.org fait-il citer votre site par ChatGPT ou Google AI ? Corrélations, test contrôlé, position de Google, et ce qu’il faut garder.
---

« Ajoutez du schema.org pour être cité par les IA » : le conseil est partout. Les données structurées sont utiles, mais leur effet sur les citations des IA est beaucoup moins établi qu’on ne le dit. Les études disponibles se contredisent en apparence, parce qu’elles ne mesurent pas la même chose. Cet article les présente honnêtement et en tire une ligne de conduite.

## En bref {#en-bref}

- Les pages citées par les IA portent souvent des données structurées, mais c’est une **corrélation** : ce sont aussi souvent des sites bien tenus.
- Le seul test contrôlé publié, par Ahrefs en 2026, n’a trouvé **aucune hausse significative** des citations après l’ajout de données structurées.
- Google indique qu’elles ne sont pas requises pour ses fonctions d’IA et qu’il n’existe pas de balisage spécial pour l’IA.
- Elles restent utiles pour les résultats enrichis de Google et pour décrire sans ambiguïté votre organisation et vos produits.
- Recommandation : balisage propre et exact des types essentiels, sans en attendre un effet magique sur l’IA.

## De quoi parle-t-on ? {#definition}

Les [données structurées](/glossaire/donnees-structurees) sont un code invisible pour le visiteur, le plus souvent au format JSON-LD, qui décrit le contenu d’une page selon le vocabulaire schema.org : « ceci est une organisation, voici son nom, son adresse, ses réseaux sociaux », « ceci est un produit, voici son prix ». Elles existent depuis plus de dix ans et servent notamment à obtenir des résultats enrichis dans Google (étoiles d’avis, prix, fil d’Ariane).

## Ce que montrent les études {#etudes}

^ Études sur les données structurées et les citations IA

| Étude                                                                                          | Méthode                                                                                       | Résultat                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Semrush, janvier 2026](https://www.semrush.com/blog/technical-seo-impact-on-ai-search-study/) | 5 millions d’URL citées par la recherche ChatGPT et le Mode IA de Google ; observation        | Le balisage Organization figure sur 25 % des pages citées par ChatGPT et 34 % de celles citées par le Mode IA ; le JSON-LD sur environ 30 % et 40 %                                                                            |
| [Ahrefs, mai 2026](https://ahrefs.com/blog/schema-ai-citations/)                               | 1 885 pages ayant ajouté du JSON-LD, comparées à des pages témoins ; avant/après sur 30 jours | Pas de hausse : +2,4 % sur le Mode IA et +2,2 % sur ChatGPT, non significatifs ; −4,6 % sur les Aperçus IA, écart significatif, dans une baisse commune aux deux groupes que l’étude n’attribue pas avec certitude au balisage |

### Les études d’observation

L’étude Semrush décrit ce que l’on trouve sur les pages citées : des balisages Organization, Article ou fil d’Ariane sont fréquents, tandis que les balisages FAQ ou Product sont rares (quelques pour cent). Semrush le dit lui-même : ces corrélations ne prouvent pas de lien de cause. Les sites qui soignent leurs données structurées soignent en général tout le reste, et c’est peut-être ce reste qui leur vaut d’être cités.

### Le test contrôlé d’Ahrefs

Ahrefs a cherché à isoler l’effet. L’équipe a repéré des pages déjà citées par les IA qui ont ajouté du JSON-LD entre août 2025 et mars 2026, et les a comparées à des pages similaires qui n’en ont pas ajouté, 30 jours avant et 30 jours après. Résultat : aucune hausse significative des citations. Sur le Mode IA (+2,4 %) et ChatGPT (+2,2 %), les écarts avec les pages témoins ne sont pas significatifs. Sur les Aperçus IA, les pages balisées ont reculé un peu plus vite que les témoins (−4,6 %, écart cette fois significatif), alors que les deux groupes baissaient déjà avant l’ajout ; Ahrefs dit ne pas pouvoir distinguer un léger effet négatif du balisage d’autres facteurs.

L’article d’Ahrefs mentionne aussi une expérience de searchVIU selon laquelle cinq systèmes d’IA ignoraient le JSON-LD lorsqu’ils lisaient une page en temps réel.

> **Les limites du test.** Les pages étudiées étaient déjà très citées, l’observation ne dure que 30 jours, les différents types de balisage sont regroupés, et seul le JSON-LD présent dans le HTML a été testé. Un effet plus lent, ou un effet sur des pages encore inconnues des IA, n’est donc pas exclu. Mais aucune étude publiée ne démontre aujourd’hui qu’ajouter des données structurées augmente les citations.

## La position de Google {#google}

Dans son [guide pour les fonctions d’IA générative](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide), Google indique que les données structurées ne sont pas nécessaires pour apparaître dans les Aperçus IA ou le Mode IA, et qu’il n’existe pas de balisage schema.org spécial pour l’IA. Google continue en revanche de les recommander pour l’éligibilité aux résultats enrichis. La page [« AI features and your website »](https://developers.google.com/search/docs/appearance/ai-features) dit la même chose.

## Pourquoi les garder quand même {#pourquoi}

Ne pas attendre d’effet direct sur les citations ne veut pas dire que les données structurées sont inutiles :

- **Résultats enrichis.** Prix, disponibilité, avis, fil d’Ariane : ces affichages dans Google restent un avantage concret en SEO.
- **Identité sans ambiguïté.** Un balisage Organization avec votre nom exact, votre logo, vos coordonnées et vos profils officiels (propriété sameAs) aide les moteurs à relier les informations qui vous concernent. Pour une marque dont le nom ressemble à un mot courant ou à une autre entreprise, c’est précieux.
- **Commerce.** Les flux produits (Merchant Center, flux pour les assistants d’achat) reposent sur des données structurées propres. Voir notre page pour l’[e-commerce](/secteurs/e-commerce).
- **Cohérence.** Rédiger le balisage oblige à fixer des informations officielles (raison sociale, adresse, horaires), qui doivent ensuite être identiques partout.

## Pourquoi les études semblent se contredire {#contradiction}

Les deux types d’études ne répondent pas à la même question. L’observation répond à « que trouve-t-on sur les pages citées ? ». Le test contrôlé répond à « que se passe-t-il quand on ajoute du balisage, toutes choses égales par ailleurs ? ». Une page citée par les IA a souvent des données structurées parce qu’elle appartient à un site bien construit, maintenu par une équipe attentive au SEO ; ce n’est pas pour autant le balisage qui la fait citer.

Il existe aussi une explication technique plausible : un assistant qui lit une page en temps réel extrait surtout le texte visible pour le résumer. Le JSON-LD, placé dans le code, n’est pas forcément transmis au modèle. Les moteurs de recherche, eux, l’utilisent pour comprendre la page et produire des résultats enrichis. C’est cohérent avec ce que dit Google : utile pour la recherche, pas nécessaire pour l’IA générative.

## Ce qu’il faut baliser, concrètement {#quoi-baliser}

Pour la plupart des entreprises, quelques types suffisent :

1. **Organization** (ou LocalBusiness pour un établissement physique) sur la page d’accueil : nom, logo, URL, coordonnées, profils officiels.
2. **BreadcrumbList** sur les pages internes.
3. **Article** sur les articles de blog et guides, avec la date de publication et de mise à jour.
4. **Product** avec prix et disponibilité pour les boutiques en ligne.
5. **FAQPage** uniquement si la FAQ est visible sur la page.

Exemple minimal pour une entreprise fictive :

```
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "Exemple Assurances",
  "url": "https://www.exemple-assurances.ci",
  "logo": "https://www.exemple-assurances.ci/logo.png",
  "address": {
    "@type": "PostalAddress",
    "addressLocality": "Abidjan",
    "addressCountry": "CI"
  },
  "sameAs": [
    "https://www.linkedin.com/company/exemple-assurances"
  ]
}
```

Règle d’or : le balisage doit décrire ce qui est **visible** sur la page et être **exact**. Un prix balisé différent du prix affiché, ou des avis inventés, vous exposent à une action manuelle de Google et sapent la confiance.

## Où se situe la priorité {#priorite}

Si votre temps est limité, l’ordre que nous recommandons est le suivant : d’abord l’accès des [robots IA](/ressources/robots-ia-robots-txt) et le contenu lisible sans JavaScript, ensuite des pages qui répondent réellement aux questions de vos clients (voir [rédiger des contenus que les IA citent](/ressources/rediger-pour-les-ia)), puis les données structurées essentielles. L’[audit GEO gratuit](/audit) vérifie la présence de données structurées sur votre page d’accueil, et le [Kit GEO](/fonctionnalites#kit) de Mentazia fournit le balisage prêt à copier à partir de vos informations.

## Questions fréquentes {#faq}

### Les données structurées FAQ font-elles citer mes réponses par ChatGPT ?

Aucune étude ne le démontre. Dans l’étude Semrush, le balisage FAQ ne figurait que sur quelques pour cent des pages citées. Une FAQ utile, visible sur la page, a plus de valeur que son balisage.

### JSON-LD, Microdata ou RDFa : lequel choisir ?

Google [recommande le JSON-LD](https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data) quand votre site le permet ; il est aussi plus simple à maintenir. Le test d’Ahrefs ne portait d’ailleurs que sur ce format.

### Faut-il retirer mes données structurées puisqu’elles n’aident pas l’IA ?

Non. Elles servent aux résultats enrichis et à la description de votre entreprise. Elles ne sont simplement pas un levier GEO prouvé à elles seules.
