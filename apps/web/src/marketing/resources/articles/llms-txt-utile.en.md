---

title: Is llms.txt Worth It? What the Data Actually Shows
metaTitle: Does llms.txt Work? What the Studies Show
description: Does an llms.txt file improve your visibility in ChatGPT or Google? What the Ahrefs and SE Ranking studies found, Google’s position, and when one makes sense.
---

llms.txt is often pitched as "robots.txt for AI", a must-have to get cited by ChatGPT. The evidence says otherwise. Studies published in 2025 and 2026 find no measurable effect on citations, and Google says it does not use the file. Here is what is known, what is not, and our recommendation.

## Key Takeaways {#en-bref}

- llms.txt is a 2024 **proposal**, not a standard adopted by the major engines.
- Google says its Search does not use it: creating one does no harm and no good.
- Across roughly 300,000 domains, SE Ranking found **no link** between having the file and how often a site is cited by AI.
- Ahrefs found that 97% of the llms.txt files it studied received **zero requests** in a month.
- It may help coding agents and documentation sites. For most brands it is a low-priority task.

## What Is llms.txt? {#definition}

The [llms.txt format](https://llmstxt.org/) was proposed by Jeremy Howard in September 2024: a Markdown file at the site root that summarizes the site and lists its most useful pages, so a language model does not have to wade through cluttered HTML. The only required element is an H1 with the site name; a summary, annotated link sections and an "Optional" section can follow. See our [glossary entry](/en/glossary/llms-txt).

It is not robots.txt, which actually allows or blocks crawlers. llms.txt blocks nothing; it is a reading suggestion.

## What the Studies Say {#studies}

^ Published studies on llms.txt

| Study                                                       | Data                               | Finding                                                                                        |
| ----------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| [SE Ranking](https://seranking.com/blog/llms-txt/)          | About 300,000 domains              | No measurable link between llms.txt and AI citations; removing the variable improved the model |
| [Ahrefs, June 2026](https://ahrefs.com/blog/llmstxt-study/) | 137,210 domains, May 2026 requests | About 28% publish a file; 97% of those got no requests that month                              |

**SE Ranking** compared file presence with how often domains were cited in AI answers. About 10% had one. Neither correlation tests nor a machine-learning model found an effect. As [Search Engine Journal](https://www.searchenginejournal.com/llms-txt-shows-no-clear-effect-on-ai-citations-based-on-300k-domains/561542/) summarized, SE Ranking saw no direct impact on citation frequency, at least not yet.

**Ahrefs** looked at requests to llms.txt files across 137,210 domains. Nearly all files got no traffic; most bots that did read them were not AI tools but SEO auditors and generic crawlers; identified AI bots made up about a fifth of requests; and AI bots never requested a missing llms.txt. Ahrefs concludes the file has little practical use for AI search visibility today, with coding agents as a possible exception.

> **Limits.** Ahrefs’ customers skew technical, the window is one month, and a bot fetching a file does not prove it uses it. SE Ranking measured correlation within one model and warns the result is context-dependent and may age quickly. Engines may adopt the file later.

## Google’s Position {#google}

In its [guide to optimizing for generative AI](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide), Google lists llms.txt among files Search does not need: Search does not use it, and creating one neither helps nor hurts. As far as we know, OpenAI, Anthropic and Perplexity do not mention it in their crawler documentation.

## Should You Create One? {#recommendation}

1. **It is not a priority.** First make sure your [robots.txt](/en/resources/ai-crawlers-robots-txt) does not block AI crawlers and your content is readable without JavaScript. Those have a direct, documented effect.
2. **If you have technical docs or an API**, an llms.txt may help developers using coding assistants. That is the most credible use case today.
3. **If you publish one**, keep it short, accurate and current. A file pointing to deleted pages or stale prices does more harm than good.
4. **Do not expect a citation lift**, and do not pay a vendor for this deliverable alone.

For transparency: Mentazia publishes an llms.txt. It costs us little, because it is generated from the same data as our pages, but we expect no proven effect on citations. The [free GEO audit](/en/audit) checks for it among other items, but it weighs little in the score, far behind AI crawler access and content readable without JavaScript.

## What Has a Documented Effect Instead {#alternatives}

If you have one hour to spend on AI visibility, it is better used on:

- **Allowing answer crawlers** (OAI-SearchBot, Claude-SearchBot, PerplexityBot) in robots.txt. Their operators document that blocking them removes you from their results.
- **Serving content in the HTML**, without relying on JavaScript for the main text.
- **Submitting your sitemap** to Google and Bing, and announcing new pages with [IndexNow](/en/glossary/indexnow).
- **Fixing wrong facts** AI states about you, at the source.
- **Earning one mention** in a publication or comparison site AI cites in your industry. See [brand mentions and AI visibility](/en/resources/brand-mentions-ai-visibility).

## Frequently Asked Questions {#faq}

### Does llms.txt replace robots.txt?

No. robots.txt controls crawler access; llms.txt neither blocks nor allows anything.

### Does ChatGPT read llms.txt files?

Ahrefs saw GPTBot, OpenAI’s training crawler, as the AI bot fetching them most, but nothing shows the files shape ChatGPT’s answers. As far as we know, OpenAI documents no such use for search.

### What about llms-full.txt?

It is a variant holding the site’s full text. It is not part of the original proposal, and the same caveats apply.
