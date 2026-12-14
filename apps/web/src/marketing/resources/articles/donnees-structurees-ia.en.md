---

title: Structured Data and AI Search: What the Studies Really Show
metaTitle: Schema Markup and AI Citations: Does It Help?
description: Does schema.org markup get your site cited by ChatGPT or Google AI? Correlation studies, a controlled test and Google’s position: an honest review and what to keep.
---

"Add schema to get cited by AI" is everywhere. Structured data is useful, but its effect on AI citations is far less proven than claimed. The available studies seem to contradict each other because they measure different things. Here they are, side by side, with a practical takeaway.

## Key Takeaways {#en-bref}

- Pages cited by AI often carry structured data, but that is a **correlation**: they also tend to be well-maintained sites.
- The only published controlled test, by Ahrefs in 2026, found **no significant citation uplift** after adding schema.
- Google says structured data is not required for its AI features and there is no special AI markup.
- It still helps with Google rich results and with describing your organization and products unambiguously.
- Recommendation: clean, accurate markup for the essential types, without expecting an AI miracle.

## What We Mean {#definition}

[Structured data](/en/glossary/structured-data) is markup invisible to visitors, usually JSON-LD, describing a page with the schema.org vocabulary: "this is an organization, here is its name, address and profiles", "this is a product, here is its price". It powers Google rich results such as review stars, prices and breadcrumbs.

## What the Studies Show {#studies}

^ Studies on structured data and AI citations

| Study                                                                                          | Method                                                                       | Finding                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Semrush, January 2026](https://www.semrush.com/blog/technical-seo-impact-on-ai-search-study/) | 5 million URLs cited by ChatGPT Search and Google AI Mode; observational     | Organization markup on 25% of ChatGPT-cited and 34% of AI Mode-cited pages; JSON-LD on about 30% and 40%                                                                                                   |
| [Ahrefs, May 2026](https://ahrefs.com/blog/schema-ai-citations/)                               | 1,885 pages that added JSON-LD vs matched controls; 30 days before and after | No uplift: +2.4% on AI Mode and +2.2% on ChatGPT, not significant; −4.6% on AI Overviews, a significant gap, within a decline shared by both groups that the study does not firmly attribute to the markup |

**Observational data.** Semrush describes what cited pages carry: Organization, Article and breadcrumb markup are common, FAQ and Product markup rare. Semrush itself says these correlations do not prove causation.

**The controlled test.** Ahrefs compared already-cited pages that added JSON-LD between August 2025 and March 2026 with similar pages that did not. No significant citation lift: the AI Mode (+2.4%) and ChatGPT (+2.2%) gaps with control pages are not significant. On AI Overviews, pages with markup fell slightly faster than controls (−4.6%, a significant gap this time), while both groups were already declining before the change; Ahrefs says it cannot tell a small negative effect of the markup from other factors. Ahrefs also cites a searchVIU experiment in which five AI systems ignored JSON-LD when reading pages in real time.

> **Test limits.** The pages were already heavily cited, the window was 30 days, schema types were pooled, and only static JSON-LD was tested. A slower effect, or an effect on pages AI does not know yet, cannot be ruled out. But no published study shows that adding structured data increases citations.

## Google’s Position {#google}

Google’s [guide to generative AI features](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide) and its page [AI features and your website](https://developers.google.com/search/docs/appearance/ai-features) both say structured data is not required for AI Overviews or AI Mode and that there is no special schema for AI. Google still recommends it for rich results.

## Why Keep It Anyway {#why}

- **Rich results** (price, availability, reviews, breadcrumbs) remain a concrete SEO advantage.
- **Unambiguous identity.** Organization markup with your exact name, logo, contact details and official profiles (sameAs) helps engines connect facts about you, valuable if your name resembles a common word or another company.
- **Commerce.** Product feeds for Merchant Center and shopping assistants rely on clean structured data. See [ecommerce](/en/industries/ecommerce).
- **Consistency.** Writing markup forces you to settle official facts that must then match everywhere.

## What to Mark Up {#what}

1. **Organization** (or LocalBusiness) on the home page.
2. **BreadcrumbList** on inner pages.
3. **Article** on posts and guides, with published and modified dates.
4. **Product** with price and availability for online stores.
5. **FAQPage** only when the FAQ is visible on the page.

```
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "Example Insurance",
  "url": "https://www.example-insurance.com",
  "logo": "https://www.example-insurance.com/logo.png",
  "sameAs": ["https://www.linkedin.com/company/example-insurance"]
}
```

Markup must describe what is **visible** and be **accurate**. A marked-up price that differs from the displayed one, or invented reviews, invite a Google manual action.

## Where It Ranks in Your Priorities {#priority}

First, [AI crawler access](/en/resources/ai-crawlers-robots-txt) and JavaScript-free content; then pages that truly answer customer questions (see [writing content AI will cite](/en/resources/write-content-ai-cites)); then essential structured data. The [free GEO audit](/en/audit) checks for structured data on your home page, and Mentazia’s [GEO kit](/en/features#kit) generates ready-to-paste markup from your details.

## Frequently Asked Questions {#faq}

### Will FAQ markup get my answers cited by ChatGPT?

No study shows that. In Semrush’s data, FAQ markup appeared on only a few percent of cited pages. A useful, visible FAQ matters more than its markup.

### Should I remove structured data since it does not help AI?

No. It serves rich results and describes your business. It is simply not a proven GEO lever on its own.
