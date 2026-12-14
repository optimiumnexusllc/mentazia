---

title: How to Measure Your Brand’s Visibility in AI Answers
metaTitle: How to Measure AI Visibility: Metrics and Method
description: How to reliably measure whether ChatGPT, Gemini or Google AI mention your brand: picking questions, number of runs, useful metrics and free data sources.
---

"Does ChatGPT mention us?" is a simple question with a messy answer: ask twice, get two different responses. Measuring AI visibility takes a method, or you end up making decisions on noise. This guide covers what to measure, how, and how to read the numbers.

## Key Takeaways {#en-bref}

- AI answers vary a lot: a SparkToro study found the same brand list repeated less than 1% of the time.
- The reliable metric is a **frequency**: the share of answers mentioning your brand, across a set of questions asked several times.
- Pick 20 to 50 real customer questions, without your brand name, in your customers’ language and country.
- Add the engines’ free reports: Google Search Console and Bing Webmaster Tools now publish AI citation data.
- Be wary of "AI rankings" presented as stable positions.

## Why One Question Is Not Enough {#variability}

Language models answer with some randomness, and search-backed assistants do not always read the same pages. Rand Fishkin (SparkToro) and Patrick O’Donnell (Gumshoe) had 12 brand-recommendation prompts run 60 to 100 times each on ChatGPT, Claude and Google, 2,961 responses in total. As [reported by Search Engine Journal](https://www.searchenginejournal.com/ai-recommendations-change-with-nearly-every-query-sparktoro/566242/), the same list came back less than 1% of the time, and in the same order less than 0.1% of the time.

Two more lessons matter for measurement:

- **How often a brand appears is far more stable than its rank.** Across hundreds of varied headphone prompts, a few brands showed up in 55% to 77% of answers.
- **People phrase questions very differently.** 142 participants wrote their own prompt for the same need, with very little overlap. Measuring one phrasing gives a partial picture.

> **A limit to know.** The study is not peer-reviewed, and its authors call for larger follow-ups, including on how many runs are needed. It is still the clearest public measurement of answer variability.

## The Metrics That Matter {#metrics}

^ AI visibility metrics

| Metric                                           | What it measures                         | How to read it                                |
| ------------------------------------------------ | ---------------------------------------- | --------------------------------------------- |
| [AI visibility](/en/glossary/ai-visibility)      | Share of answers that mention your brand | The core metric; watch the trend              |
| [Share of voice](/en/glossary/ai-share-of-voice) | Your mentions relative to competitors’   | Places your brand in its market               |
| Mention rank                                     | Order of appearance in lists             | Only meaningful averaged over many answers    |
| [Sentiment](/en/glossary/ai-sentiment)           | Tone used about you                      | A negative mention can hurt more than absence |
| [Cited sources](/en/glossary/cited-source)       | Pages the AI relies on                   | Tells you where to be present                 |
| Accuracy                                         | Correct or wrong facts about you         | Flags errors to fix (pricing, address, offer) |

## Step by Step {#method}

### 1. Build the Question Set

Start from real customer questions: sales inquiries, Google queries that bring traffic, questions on social media. Aim for 20 to 50, spread across the journey: discovery ("how to choose a CRM for a small team"), comparison ("best CRMs for small teams"), decision ("CRM with WhatsApp integration, pricing").

Key rule: **no question may contain your brand name**, or the AI will mention you by definition. Keep a few branded questions separately to check accuracy and sentiment. Each question you follow is a [tracked prompt](/en/glossary/tracked-prompt).

### 2. Fix the Context: Language, Country, Engine

A buyer in Montreal writing in French does not get the same answer as a user in Texas writing in English. Ask in your customers’ language and, where possible, from their country. Measure each engine that matters separately: ChatGPT, Google (AI Overviews and AI Mode), Gemini, Copilot, Perplexity, Claude.

### 3. Repeat the Runs

Simple statistics show why: if your brand appears in 3 answers out of 10, its true frequency lies, at the usual 95% confidence level, somewhere between roughly 11% and 60%. With 30 mentions out of 100 answers, the range narrows to about 22% to 40%. The more answers you collect, the clearer the trend.

### 4. Read the Answers, Do Not Just Count Them

For each answer, note whether you are mentioned, at what rank, in what tone, with which facts (and whether they are right), which competitors appear and which sources are shown. Sources are often the most actionable data: they tell you which media, comparison sites or directories shape the answer.

### 5. Track Over Time and Tie It to Actions

Compute visibility weekly, log what you did (new page, press coverage, technical fix) and watch the change over several weeks. Always compare with competitors on the same questions: if everyone drops, the engine may have changed.

## Free Data Sources {#free}

**Google Search Console.** Google says its generative AI performance report shows clicks, impressions, query groups and impression share for AI features ([Google documentation](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)).

**Bing Webmaster Tools.** In February 2026 Microsoft launched an [AI Performance report](https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview) counting citations of your pages in Copilot, Bing AI summaries and some partners, with a sample of the grounding queries. In June 2026 it added [intents, topics, citation share and period comparison](https://blogs.bing.com/search/June-2026/New-AI-Visibility-Insights-in-Bing-Webmaster-Tools-Intents-Topics-Citation-Share-Compare). Microsoft notes the data says nothing about placement within the answer.

**Your own analytics.** Traffic from AI assistants shows up in analytics and server logs, with caveats: see [how to track AI referral traffic](/en/resources/track-ai-referral-traffic).

## Pitfalls {#pitfalls}

- **"AI positions" sold as rankings.** Given the variability, a single rank means little. Always ask how many answers a metric is based on.
- **Too few or too similar questions.** Ten variants of one sentence are not ten questions.
- **Different interfaces.** API answers without web search can differ from what users see in the app. A good setup states what it queries.
- **Confusing visibility with traffic.** A mention without a click still has value, but it will not show in your visit stats.

## Scaling Up {#tools}

Beyond a handful of questions, manual tracking breaks down: 30 questions × 6 engines × several runs a week is hundreds of answers to read. That is what GEO tracking tools are for; see [how to choose a GEO tool](/en/resources/choose-a-geo-tool). Mentazia asks your questions daily, from your customers’ country and in their language, and publishes its [methodology](/en/methodology). For a free first snapshot, the [AI check](/en/ai-check) queries up to three engines live.

## Frequently Asked Questions {#faq}

### How many questions should I track?

Between 20 and 50 per brand, spread across discovery, comparison and decision.

### How often should I measure?

Answers change daily; daily runs aggregated weekly give a readable trend. A one-off monthly check is too exposed to chance.

### What if an AI states something wrong about my brand?

Fix the source: your site, directory listings, Google Business Profile and any article carrying the error. Consistent, correct information everywhere eventually replaces it.
