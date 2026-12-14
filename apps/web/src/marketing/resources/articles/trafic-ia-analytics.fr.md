---

title: Trafic venant de ChatGPT et des IA : le repérer dans GA4 et vos journaux
metaTitle: Trafic ChatGPT et IA dans Google Analytics 4 : le guide
description: Repérer les visites envoyées par ChatGPT, Perplexity, Gemini ou Copilot dans Google Analytics 4 et vos journaux serveur, et pourquoi une partie reste invisible.
---

Vos clients découvrent votre marque dans une réponse de ChatGPT, cliquent sur une source, arrivent sur votre site. Mais dans vos statistiques, cette visite apparaît-elle comme venant de ChatGPT, de Google ou en « direct » ? Repérer le trafic envoyé par les IA est possible en partie, à condition de connaître les limites. Voici la méthode, pas à pas.

## En bref {#en-bref}

- Les assistants IA envoient un trafic encore modeste mais souvent qualifié ; Semrush estime qu’un visiteur venant de la recherche IA vaut en moyenne 4,4 fois un visiteur organique classique.
- Dans Google Analytics 4, créez un **groupe de canaux personnalisé** « Assistants IA » basé sur les domaines référents (chatgpt.com, perplexity.ai, gemini.google.com, copilot.microsoft.com…).
- ChatGPT ajoute en principe le paramètre **utm_source=chatgpt.com** à ses liens, mais ce marquage a déjà disparu temporairement : surveillez-le.
- Une partie du trafic IA reste invisible : applications mobiles sans référent, clics depuis les Aperçus IA comptés comme Google.
- Vos journaux serveur montrent aussi les **robots** des IA, y compris ceux qui visitent une page à la demande d’un utilisateur.

## Pourquoi c’est important {#pourquoi}

Le trafic venant des IA reste faible en volume pour la plupart des sites, mais sa valeur semble élevée. [Semrush avance](https://www.semrush.com/blog/ai-search-seo-traffic-study/) qu’un visiteur venant de la recherche IA vaut en moyenne 4,4 fois un visiteur organique, sur la base du taux de conversion. Semrush ne détaille pas son échantillon et l’étude porte sur des sujets de marketing numérique : retenez la tendance, pas le chiffre exact. Mesurer votre propre trafic IA est le seul moyen de savoir ce qu’il en est chez vous.

C’est aussi un indicateur de résultat pour vos actions GEO : si votre [visibilité dans les IA](/ressources/mesurer-visibilite-ia) augmente, le trafic qu’elles envoient devrait suivre, même avec retard.

## Étape 1 : créer un canal « Assistants IA » dans GA4 {#ga4}

Par défaut, Google Analytics 4 range souvent ces visites dans « Referral » (sites référents), mélangées au reste. La solution consiste à créer un groupe de canaux personnalisé.

1. Dans GA4, ouvrez **Administration**, puis, sous **Affichage des données**, **Groupes de canaux** ([aide Google Analytics](https://support.google.com/analytics/answer/13051316)).
2. Créez un nouveau groupe (en copiant le groupe par défaut) et ajoutez un canal nommé « Assistants IA ».
3. Condition : **Source** correspond à l’expression régulière suivante (adaptez la liste à vos marchés) :

```
chatgpt\.com|chat\.openai\.com|perplexity\.ai|gemini\.google\.com|copilot\.microsoft\.com|claude\.ai|chat\.mistral\.ai|chat\.deepseek\.com
```

4. Placez ce canal **au-dessus** du canal « Referral » : une visite est rangée dans le premier canal dont elle remplit la condition.
5. Enregistrez, puis consultez le rapport **Acquisition de trafic** avec ce groupe de canaux. Google indique que les groupes personnalisés peuvent s’appliquer rétroactivement aux rapports. Une propriété standard peut compter deux groupes personnalisés.

Ajoutez une exploration qui croise ce canal avec les pages de destination : vous verrez quelles pages les IA envoient le plus, souvent des guides et des pages de comparaison.

## Étape 2 : surveiller le marquage utm de ChatGPT {#utm}

ChatGPT ajoute en principe le paramètre utm_source=chatgpt.com aux liens sur lesquels on clique dans ses réponses, ce qui permet de reconnaître la visite même sans référent. Mais ce marquage n’est pas garanti : en octobre 2026, [Search Engine Roundtable rapportait](https://www.seroundtable.com/utm-parameters-missing-chatgpt-42299.html) que les paramètres avaient disparu des liens, et que des visites ChatGPT se retrouvaient comptées en « direct ». Le problème a été présenté comme un bug et corrigé en quelques jours, mais les données de la période sont restées faussées.

Leçon pratique : surveillez chaque semaine la part du canal « Assistants IA ». Une chute brutale accompagnée d’une hausse du « direct » sur les mêmes pages signale probablement un changement de marquage, pas une perte réelle.

## Ce qui reste invisible {#invisible}

Soyons clairs sur les limites :

- **Les applications mobiles et de bureau** ne transmettent pas toujours de référent. Une partie des visites venues des applications ChatGPT, Gemini ou Copilot arrive en « direct ».
- **Les clics depuis les Aperçus IA et le Mode IA de Google** arrivent comme du trafic Google ordinaire. GA4 ne les distingue pas. Pour ces fonctions, utilisez le rapport consacré à l’IA générative dans la Search Console, que Google mentionne dans sa [documentation](https://developers.google.com/search/docs/appearance/ai-features).
- **Copilot et Bing** : le [rapport AI Performance de Bing Webmaster Tools](https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview) compte les citations de vos pages, mais pas les clics.
- **L’effet indirect** : l’utilisateur qui lit votre nom dans une réponse puis tape votre adresse ou cherche votre marque sur Google n’est jamais attribué à l’IA. C’est souvent la plus grande part de la valeur.

Conséquence : le trafic IA mesuré est un **minimum**, pas un total. Regardez aussi l’évolution des recherches sur votre nom de marque et du trafic direct.

## Étape 3 : lire vos journaux serveur {#journaux}

Vos journaux de serveur (ou ceux de votre CDN) enregistrent le nom des robots qui visitent vos pages. Trois catégories sont intéressantes :

- **Les robots de recherche** (OAI-SearchBot, Claude-SearchBot, PerplexityBot) : ils indexent vos pages pour leurs moteurs. Leur absence peut signaler un blocage.
- **Les robots à la demande** (ChatGPT-User, Claude-User, Perplexity-User) : leur passage signifie souvent qu’un utilisateur a posé une question qui a conduit l’assistant à lire votre page. C’est un signal de visibilité, même sans clic.
- **Les robots d’entraînement** (GPTBot, ClaudeBot) : utiles pour savoir qui collecte vos contenus.

Les données de [Cloudflare](https://blog.cloudflare.com/crawlers-click-ai-bots-training/) rappellent l’écart entre lecture et visites : en juillet 2025, Cloudflare comptait, pour chaque visite renvoyée, de quelques passages de robots chez Google (environ 5) à des dizaines de milliers chez Anthropic (environ 38 000), en passant par environ 41 chez Microsoft, 195 chez Perplexity et 1 091 chez OpenAI. Ne vous attendez pas à ce que chaque passage de robot se traduise en client.

Attention aux imitateurs : certains robots malveillants se présentent sous le nom de GPTBot ou d’autres robots connus. Les éditeurs publient des moyens de vérifier leurs robots ; reportez-vous à leur documentation, ou à notre article sur les [robots IA](/ressources/robots-ia-robots-txt).

## Étape 4 : relier le trafic aux ventes {#ventes}

Le trafic n’a de sens que relié à vos objectifs : demandes de devis, inscriptions, ventes. Dans GA4, marquez vos conversions clés comme événements clés, puis comparez le taux de conversion du canal « Assistants IA » aux autres canaux. Pour une boutique en ligne, reliez les commandes à la source de la visite.

Mentazia propose un suivi qui fait ce travail en continu : les robots IA qui lisent votre site (vrais ou imitateurs), les pages en erreur pour eux, et les visiteurs envoyés par les assistants IA reliés à vos commandes Shopify, WooCommerce ou GA4 ([trafic IA et ventes attribuées](/fonctionnalites#traffic)). Vous pouvez aussi tout faire à la main avec les étapes ci-dessus.

## Un exemple de lecture {#exemple}

Une école de commerce à Dakar crée le canal « Assistants IA » en janvier. En trois mois, elle constate que l’essentiel de ce trafic arrive sur deux pages : « frais de scolarité » et « équivalence des diplômes ». Elle en déduit que les IA la citent sur des questions de comparaison, enrichit ces deux pages (montants datés, conditions d’admission, débouchés), et suit l’évolution. Elle surveille aussi la hausse des recherches sur son nom, signe indirect d’une meilleure visibilité. Voir notre page pour le secteur de l’[éducation](/secteurs/education).

## Questions fréquentes {#faq}

### Le trafic venant de ChatGPT est-il compté comme du référencement naturel ?

Non. Par défaut, GA4 le classe en général dans « Referral » ou, sans référent, en « Direct ». D’où l’intérêt d’un canal dédié.

### Peut-on distinguer les clics venant des Aperçus IA de Google ?

Pas dans GA4 : ils arrivent comme du trafic Google. La Search Console propose un rapport consacré aux fonctions d’IA générative.

### Pourquoi mon trafic IA est-il si faible alors que l’IA me cite ?

Parce qu’une citation ne produit pas toujours de clic, et qu’une partie des clics arrive sans référent. Suivez aussi votre visibilité dans les réponses et les recherches sur votre marque.
