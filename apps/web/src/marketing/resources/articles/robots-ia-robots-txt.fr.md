---

title: Robots IA et robots.txt : qui autoriser, qui bloquer
metaTitle: Robots IA et robots.txt : GPTBot, ClaudeBot, qui bloquer ?
description: GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended : à quoi sert chaque robot IA, lesquels bloquer sans perdre de visibilité, et un robots.txt type.
---

Faut-il bloquer GPTBot ? La question revient dans toutes les directions marketing depuis 2023. La bonne réponse dépend d’une distinction que beaucoup ignorent : les éditeurs d’IA utilisent des robots différents pour **entraîner** leurs modèles et pour **répondre** aux questions en temps réel. Bloquer les premiers est un choix légitime ; bloquer les seconds vous rend invisible. Voici comment s’y retrouver.

## En bref {#en-bref}

- Chaque grand éditeur d’IA sépare ses robots : entraînement d’un côté, recherche et réponse de l’autre.
- Bloquer **GPTBot** ou **ClaudeBot** (entraînement) n’empêche pas ChatGPT ou Claude de vous citer dans leurs réponses avec recherche.
- Bloquer **OAI-SearchBot**, **Claude-SearchBot** ou **PerplexityBot** vous retire de leurs résultats de recherche.
- Le jeton **Google-Extended** n’affecte ni votre classement ni votre présence dans la recherche Google.
- Les robots qui agissent à la demande d’un utilisateur (ChatGPT-User, Perplexity-User) peuvent ne pas suivre robots.txt.

## Trois familles de robots {#familles}

Les [robots IA](/glossaire/robots-ia) se rangent en trois familles, avec des conséquences très différentes :

1. **Les robots d’entraînement** collectent des pages qui peuvent servir à entraîner de futurs modèles. Les bloquer signifie : « n’utilisez pas mes contenus pour entraîner vos IA ». Effet sur votre visibilité immédiate : aucun, d’après la documentation des éditeurs ; effet à long terme sur ce que les modèles « savent » de vous : possible, mais non mesuré.
2. **Les robots de recherche** construisent l’index dans lequel l’assistant cherche avant de répondre. Les bloquer vous retire de ces réponses.
3. **Les robots à la demande** visitent une page parce qu’un utilisateur l’a demandé (par exemple en collant un lien). Comme l’action vient d’un humain, les éditeurs indiquent que robots.txt peut ne pas s’appliquer.

## Le tableau des principaux robots {#tableau}

^ Principaux robots IA et effet d’un blocage dans robots.txt

| Robot            | Éditeur    | Rôle                                                           | Si vous le bloquez                                                                      |
| ---------------- | ---------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| GPTBot           | OpenAI     | Entraînement des modèles                                       | Vos contenus ne servent plus à l’entraînement ; la recherche ChatGPT n’est pas affectée |
| OAI-SearchBot    | OpenAI     | Index de la recherche ChatGPT                                  | Vous disparaissez des réponses avec recherche (lien de navigation possible)             |
| ChatGPT-User     | OpenAI     | Visite à la demande d’un utilisateur                           | robots.txt peut ne pas s’appliquer                                                      |
| ClaudeBot        | Anthropic  | Entraînement des modèles                                       | Vos futurs contenus sont exclus de l’entraînement                                       |
| Claude-SearchBot | Anthropic  | Index de recherche de Claude                                   | Vos pages ne sont plus indexées pour la recherche de Claude                             |
| Claude-User      | Anthropic  | Visite à la demande d’un utilisateur                           | Claude ne peut plus lire vos pages quand un utilisateur le demande                      |
| PerplexityBot    | Perplexity | Index de recherche (pas d’entraînement selon Perplexity)       | Vous n’apparaissez plus dans les résultats de Perplexity                                |
| Perplexity-User  | Perplexity | Visite à la demande d’un utilisateur                           | Ignore généralement robots.txt selon Perplexity                                         |
| Google-Extended  | Google     | Jeton de contrôle : entraînement et produits IA hors recherche | Aucun effet sur la recherche Google ni sur le classement                                |

Sources : documentation officielle d’[OpenAI](https://developers.openai.com/api/docs/bots), d’[Anthropic](https://support.claude.com/en/articles/8896518), de [Perplexity](https://docs.perplexity.ai/docs/resources/perplexity-crawlers) et de [Google](https://developers.google.com/crawling/docs/google-extended). Les noms et rôles évoluent : vérifiez ces pages avant toute modification importante.

## Ce que disent précisément les éditeurs {#editeurs}

### OpenAI

OpenAI indique que chaque réglage est indépendant : vous pouvez autoriser OAI-SearchBot pour apparaître dans la recherche tout en interdisant GPTBot pour l’entraînement. Si les deux sont autorisés, OpenAI peut utiliser un seul passage pour les deux usages. Un site qui bloque OAI-SearchBot n’apparaît plus dans les réponses de la recherche ChatGPT, mais peut encore figurer comme simple lien de navigation. Les changements de robots.txt mettent environ 24 heures à être pris en compte.

### Anthropic

Anthropic exploite trois robots : ClaudeBot pour l’entraînement, Claude-User pour les visites demandées par un utilisateur, Claude-SearchBot pour la recherche. Anthropic précise que le blocage par adresse IP peut ne pas suffire à vous exclure : utilisez robots.txt.

### Perplexity

Perplexity indique que PerplexityBot sert à faire apparaître et à lier les sites dans ses résultats et n’est pas utilisé pour entraîner des modèles de fondation. Perplexity-User, déclenché par une question d’utilisateur, ignore généralement robots.txt.

### Google

Google-Extended n’est pas un robot à part entière mais un jeton lu dans robots.txt. Il contrôle l’utilisation de vos contenus pour entraîner les futurs modèles d’IA générative de Google et pour les produits d’IA de Google hors de la recherche. Il n’a aucun effet sur votre inclusion ni sur votre classement dans Google Search. Pour les Aperçus IA et le Mode IA, Google renvoie à un réglage dédié dans la Search Console. Voir notre article sur les [Aperçus IA de Google](/ressources/optimiser-apercus-ia-google).

## Le dilemme de l’entraînement {#dilemme}

Faut-il laisser les IA s’entraîner sur vos contenus ? Il n’y a pas de bonne réponse universelle, mais quelques repères.

Les éditeurs de presse et les sites dont le contenu est le produit (études, formations, bases de données) ont des raisons solides de bloquer l’entraînement : leurs textes ont une valeur commerciale directe. Les données de Cloudflare illustrent le déséquilibre : en juillet 2025, [Cloudflare mesurait](https://blog.cloudflare.com/crawlers-click-ai-bots-training/) environ 38 000 passages de robots d’Anthropic pour chaque visite renvoyée, environ 1 100 pour OpenAI et environ 5 pour Google. Sur douze mois, l’entraînement représentait environ 80 % de l’activité des robots IA observée.

Pour une marque qui veut être connue (une banque, un hôtel, un éditeur de logiciel), le calcul est souvent inverse : être bien décrit dans la « mémoire » des modèles fait partie de la visibilité. Bloquer l’entraînement ne vous retire pas des réponses avec recherche, mais peut, à terme, appauvrir ce que le modèle sait de vous sans chercher. Cet effet n’est pas mesuré publiquement.

> **Notre position.** Pour la plupart des entreprises qui cherchent des clients, nous conseillons d’autoriser les robots de recherche dans tous les cas, et de décider de l’entraînement selon la valeur commerciale de vos contenus. Pour un média ou un éditeur de contenus payants, bloquer l’entraînement est un choix défendable.

## Un robots.txt type {#exemple}

Pour une marque qui veut être visible partout et laisser l’entraînement ouvert, il suffit souvent de ne rien bloquer. Si vous souhaitez au contraire refuser l’entraînement tout en restant visible dans les réponses, le fichier peut ressembler à ceci :

```
# Recherche et réponses : autorisés
User-agent: OAI-SearchBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: PerplexityBot
Allow: /

# Entraînement des modèles : refusé
User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

User-agent: Google-Extended
Disallow: /

# Tous les autres robots
User-agent: *
Allow: /
Disallow: /compte/

Sitemap: https://www.exemple.com/sitemap.xml
```

Trois précautions : un robot suit le groupe qui le nomme le plus précisément, donc une règle « User-agent: * » ne s’applique pas à un robot qui a son propre groupe ; testez le fichier après chaque modification ; et gardez les zones privées (compte client, panier) fermées à tous. Notre [définition de robots.txt](/glossaire/robots-txt) rappelle les bases.

## Vérifier ce qui se passe vraiment {#verifier}

Un robots.txt bien écrit ne suffit pas : il faut vérifier que les robots viennent, qu’ils obtiennent vos pages sans erreur, et qu’il s’agit des vrais robots (certains robots malveillants se font passer pour GPTBot). Vos journaux de serveur ou votre CDN contiennent ces informations.

Points de contrôle utiles :

- Un pare-feu ou un service anti-robots peut bloquer les robots IA sans que votre robots.txt le dise. Vérifiez les réglages de votre hébergeur ou de votre CDN.
- Les pages en erreur (404, 500) ou trop lentes pour les robots sont des occasions perdues.
- Le contenu principal doit être présent dans le HTML : beaucoup de robots n’exécutent pas JavaScript.

L’[audit GEO gratuit](/audit) teste l’accès de 14 robots IA à votre site et le contenu lisible sans JavaScript. Dans l’application, Mentazia suit en continu les [robots IA qui visitent votre site](/fonctionnalites#traffic), distingue les vrais des imitateurs et signale les pages en erreur. Pour le trafic humain envoyé par les IA, voir [repérer le trafic venant des IA](/ressources/trafic-ia-analytics).

## Questions fréquentes {#faq}

### Bloquer GPTBot me retire-t-il de ChatGPT ?

Non, pas des réponses avec recherche, qui dépendent d’OAI-SearchBot. Cela retire vos futurs contenus de l’entraînement des modèles d’OpenAI.

### Mon site n’a pas de robots.txt : est-ce grave ?

Sans fichier, tous les robots sont autorisés par défaut. Ce n’est pas bloquant, mais un fichier propre avec l’adresse de votre sitemap reste recommandé.

### Faut-il un fichier différent pour chaque IA ?

Non. Un seul robots.txt à la racine du site, avec un groupe de règles par robot à traiter différemment.

### Combien de temps pour qu’un changement soit pris en compte ?

OpenAI annonce environ 24 heures pour sa recherche. Les autres éditeurs ne donnent pas toujours de délai : comptez quelques jours.
