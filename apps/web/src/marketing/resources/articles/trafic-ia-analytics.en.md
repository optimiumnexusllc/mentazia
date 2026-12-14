---

title: How to Track Traffic From ChatGPT and Other AI Assistants
metaTitle: Track ChatGPT and AI Referral Traffic in GA4
description: How to spot visits from ChatGPT, Perplexity, Gemini or Copilot in Google Analytics 4 and your server logs, and why part of that traffic stays invisible.
---

A buyer reads your name in a ChatGPT answer, clicks a source and lands on your site. Does your analytics credit ChatGPT, Google or "direct"? You can track part of AI traffic, as long as you know the limits.

## Key Takeaways {#en-bref}

- AI assistants send modest but often high-intent traffic; Semrush estimates the average AI search visitor is worth 4.4 times a classic organic visitor.
- In GA4, build a **custom channel group** "AI Assistants" based on referrer domains (chatgpt.com, perplexity.ai, gemini.google.com, copilot.microsoft.com…).
- ChatGPT normally appends **utm_source=chatgpt.com** to links, but that tagging has dropped out before: monitor it.
- Part of AI traffic stays invisible: apps without referrers, AI Overviews clicks counted as Google.
- Server logs also show AI **crawlers**, including fetches triggered by a user’s question.

## Why It Matters {#why}

[Semrush reports](https://www.semrush.com/blog/ai-search-seo-traffic-study/) that the average AI search visitor is worth 4.4 times an organic visitor, based on conversion rate; the sample is not detailed and covers digital marketing topics, so treat it as a trend. Your own data is the only way to know. AI traffic is also an outcome metric for GEO: as your [AI visibility](/en/resources/measure-ai-visibility) rises, it should follow.

## Step 1: Create an "AI Assistants" Channel in GA4 {#ga4}

1. In GA4, open **Admin**, then, under **Data display**, **Channel groups** ([Google Analytics help](https://support.google.com/analytics/answer/13051316)).
2. Create a new group (copy the default one) and add a channel named "AI Assistants".
3. Condition: **Source** matches this regular expression (adapt to your markets):

```
chatgpt\.com|chat\.openai\.com|perplexity\.ai|gemini\.google\.com|copilot\.microsoft\.com|claude\.ai|chat\.mistral\.ai|chat\.deepseek\.com
```

4. Move the channel **above** "Referral": a visit goes to the first channel whose condition it meets.
5. Save and view **Traffic acquisition** with this channel group. Google says custom groups can apply to reports retroactively; a standard property can have two custom groups.

Cross it with landing pages to see which pages AI sends most traffic to, often guides and comparison pages.

## Step 2: Monitor ChatGPT’s utm Tagging {#utm}

ChatGPT normally adds utm_source=chatgpt.com to clicked links. In October 2026, [Search Engine Roundtable reported](https://www.seroundtable.com/utm-parameters-missing-chatgpt-42299.html) the parameters had disappeared and ChatGPT visits were being counted as direct; it was described as a bug and fixed within days, but data for the period stayed skewed. Watch the channel weekly: a sudden drop alongside a rise in direct traffic on the same pages likely signals a tagging change, not a real loss.

## What Stays Invisible {#invisible}

- **Mobile and desktop apps** do not always pass a referrer, so some visits land in "direct".
- **Clicks from Google AI Overviews and AI Mode** arrive as ordinary Google traffic; use the generative AI report in Search Console, which Google mentions in its [documentation](https://developers.google.com/search/docs/appearance/ai-features).
- **Copilot and Bing**: the [Bing Webmaster Tools AI Performance report](https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview) counts citations, not clicks.
- **Indirect effects**: someone who reads your name and later searches for it is never credited to AI, and that is often most of the value.

Measured AI traffic is a **floor**, not a total. Watch branded searches and direct traffic too.

## Step 3: Read Your Server Logs {#logs}

Logs show which crawlers visit: **search crawlers** (OAI-SearchBot, Claude-SearchBot, PerplexityBot), **user-triggered fetchers** (ChatGPT-User, Claude-User, Perplexity-User), whose visits often mean a user’s question led the assistant to your page, and **training crawlers** (GPTBot, ClaudeBot). [Cloudflare data](https://blog.cloudflare.com/crawlers-click-ai-bots-training/) from July 2025 counted, per referred visit, from a few crawls at Google (about 5) to tens of thousands at Anthropic (about 38,000), with about 41 at Microsoft, 195 at Perplexity and 1,091 at OpenAI: do not expect every crawl to become a customer. Beware of impostors using known crawler names; see [AI crawlers and robots.txt](/en/resources/ai-crawlers-robots-txt).

## Step 4: Tie Traffic to Revenue {#revenue}

Mark key conversions as key events in GA4 and compare the "AI Assistants" conversion rate with other channels. Mentazia does this continuously: AI crawlers reading your site (real or impostors), error pages, and AI-referred visitors tied to Shopify, WooCommerce or GA4 orders ([AI traffic and attributed sales](/en/features#traffic)). Everything above can also be done by hand.

## Frequently Asked Questions {#faq}

### Is ChatGPT traffic counted as organic search?

No. GA4 usually files it under "Referral", or "Direct" without a referrer. Hence a dedicated channel.

### Can I isolate clicks from Google AI Overviews?

Not in GA4. Search Console has a report for generative AI features.

### Why is my AI traffic low when AI cites me?

A mention does not always produce a click, and some clicks arrive without a referrer. Track visibility and branded searches as well.
