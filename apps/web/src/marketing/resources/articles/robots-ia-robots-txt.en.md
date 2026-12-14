---

title: AI Crawlers and robots.txt: Which to Allow, Which to Block
metaTitle: AI Crawlers and robots.txt: GPTBot, ClaudeBot and More
description: GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended: what each AI crawler does, which you can block without losing visibility, and a sample robots.txt.
---

Should you block GPTBot? The answer hinges on a distinction many teams miss: AI companies use different crawlers to **train** their models and to **answer** questions in real time. Blocking the first is a legitimate choice; blocking the second makes you invisible.

## Key Takeaways {#en-bref}

- Every major AI company separates training crawlers from search and answer crawlers.
- Blocking **GPTBot** or **ClaudeBot** (training) does not stop ChatGPT or Claude from citing you in search-backed answers.
- Blocking **OAI-SearchBot**, **Claude-SearchBot** or **PerplexityBot** removes you from their search results.
- The **Google-Extended** token does not affect your Google Search ranking or inclusion.
- User-triggered fetchers (ChatGPT-User, Perplexity-User) may not follow robots.txt.

## Three Families of Crawlers {#families}

[AI crawlers](/en/glossary/ai-crawlers) fall into three families:

1. **Training crawlers** collect pages that may train future models. Blocking them says "do not train on my content". Per the vendors’ documentation, no effect on immediate visibility; a possible long-term effect on what models "know" about you, which nobody has measured.
2. **Search crawlers** build the index the assistant searches before answering. Blocking them removes you from those answers.
3. **User-triggered fetchers** visit a page because a person asked. Vendors say robots.txt may not apply.

## The Main Crawlers {#table}

^ Main AI crawlers and the effect of blocking them in robots.txt

| Crawler          | Company    | Role                                               | If you block it                                                     |
| ---------------- | ---------- | -------------------------------------------------- | ------------------------------------------------------------------- |
| GPTBot           | OpenAI     | Model training                                     | Content no longer used for training; ChatGPT search unaffected      |
| OAI-SearchBot    | OpenAI     | ChatGPT search index                               | You drop out of search-backed answers (navigational links possible) |
| ChatGPT-User     | OpenAI     | User-requested visits                              | robots.txt may not apply                                            |
| ClaudeBot        | Anthropic  | Model training                                     | Future content excluded from training                               |
| Claude-SearchBot | Anthropic  | Claude search index                                | Pages no longer indexed for Claude search                           |
| Claude-User      | Anthropic  | User-requested visits                              | Claude cannot read your pages when asked                            |
| PerplexityBot    | Perplexity | Search index (not training, per Perplexity)        | You no longer appear in Perplexity results                          |
| Perplexity-User  | Perplexity | User-requested visits                              | Generally ignores robots.txt, per Perplexity                        |
| Google-Extended  | Google     | Control token: training and non-Search AI products | No effect on Google Search or ranking                               |

Sources: official documentation from [OpenAI](https://developers.openai.com/api/docs/bots), [Anthropic](https://support.claude.com/en/articles/8896518), [Perplexity](https://docs.perplexity.ai/docs/resources/perplexity-crawlers) and [Google](https://developers.google.com/crawling/docs/google-extended). Names and roles change, so check these pages before any major edit.

## What the Vendors Say {#vendors}

**OpenAI** says each setting is independent: allow OAI-SearchBot for search while disallowing GPTBot for training. If both are allowed, one crawl may serve both purposes. Robots.txt changes take about 24 hours to apply to search.

**Anthropic** runs ClaudeBot (training), Claude-User (user requests) and Claude-SearchBot (search), and notes that IP blocking may not reliably opt you out: use robots.txt.

**Perplexity** says PerplexityBot surfaces and links sites in its results and is not used to train foundation models; Perplexity-User generally ignores robots.txt.

**Google-Extended** is a robots.txt token, not a separate crawler. It controls use of your content for training Google’s future generative AI models and for Google AI products outside Search, and has no effect on Search inclusion or ranking. For AI Overviews and AI Mode, Google points to a dedicated Search Console setting; see [Google AI Overviews](/en/resources/optimize-for-google-ai-overviews).

## The Training Dilemma {#dilemma}

Publishers and businesses whose content is the product (research, courses, databases) have solid reasons to block training. [Cloudflare measured](https://blog.cloudflare.com/crawlers-click-ai-bots-training/) in July 2025 roughly 38,000 Anthropic crawls per referred visit, about 1,100 for OpenAI and about 5 for Google; over twelve months, training made up about 80% of the AI crawling it observed.

For a brand that wants to be known, the math often flips: being well described in a model’s "memory" is part of visibility. Blocking training does not remove you from search-backed answers, but may over time thin out what the model knows without searching. That effect has not been measured publicly.

> **Our position.** For most businesses seeking customers, allow search crawlers in every case and decide on training based on the commercial value of your content. For publishers and paid-content businesses, blocking training is a defensible choice.

## A Sample robots.txt {#example}

To decline training while staying visible in answers:

```
# Search and answers: allowed
User-agent: OAI-SearchBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: PerplexityBot
Allow: /

# Model training: declined
User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

User-agent: Google-Extended
Disallow: /

# Everyone else
User-agent: *
Allow: /
Disallow: /account/

Sitemap: https://www.example.com/sitemap.xml
```

A crawler follows the most specific group that names it, so "User-agent: *" rules do not apply to a crawler with its own group. Test the file after every change. See our [robots.txt definition](/en/glossary/robots-txt).

## Check What Really Happens {#verify}

A firewall or bot-protection service can block AI crawlers regardless of robots.txt; error pages waste crawler visits; and some bad bots impersonate GPTBot. Check your server or CDN logs. The [free GEO audit](/en/audit) tests access for 14 AI crawlers and JavaScript-free readability, and Mentazia continuously tracks the [AI crawlers visiting your site](/en/features#traffic), telling real ones from impostors. For human visits sent by AI, see [tracking AI referral traffic](/en/resources/track-ai-referral-traffic).

## Frequently Asked Questions {#faq}

### Does blocking GPTBot remove me from ChatGPT?

Not from search-backed answers, which rely on OAI-SearchBot. It removes your future content from OpenAI’s model training.

### My site has no robots.txt. Is that a problem?

Without one, all crawlers are allowed by default. Not blocking, but a clean file listing your sitemap is still recommended.

### How long until a change takes effect?

OpenAI cites about 24 hours for search. Others do not always say; allow a few days.
