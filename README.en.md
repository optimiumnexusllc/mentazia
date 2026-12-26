<p align="center">
  <img src="apps/web/public/icons/mentazia-icon-192.png" alt="Mentazia" width="96">
</p>

<h1 align="center">Mentazia</h1>

<p align="center"><strong>Be the brand AI recommends.</strong></p>

<p align="center"><a href="README.md">Version française (complète)</a></p>

---

Customers now ask ChatGPT, Gemini, Perplexity or Google AI Mode for advice. **Mentazia measures every day whether these AI assistants cite your brand**, against your competitors, which sources they draw on, and tells you what to do to earn their recommendations (GEO, *Generative Engine Optimization*).

Built for brands and agencies in **French-speaking Africa first** (CFA franc prices, mobile money, answers read country by country), then France and international markets. The app and the public site are available in French and English.

![A brand’s dashboard: visibility, share of voice, sentiment and position against competitors](docs/captures/tableau-de-bord.png)

<sub>Screenshots use demo data: invented brands, people and sites. The interface is shown in French.</sub>

## Highlights

- **13 AI platforms, depending on the plan**: ChatGPT, Google AI Mode, Google AI Overviews, Bing AI Mode, Gemini, Qwen, DeepSeek, Grok, Mistral, Claude, Kimi, Meta AI and Perplexity.
- **Measure**: visibility, share of voice, position, sentiment, full answers, web searches and cited sources, accuracy of what AI says about you, AI demand, AI traffic and AI revenue.
- **Act**: opportunities, a 30/60/90-day GEO Kit, one-click changes through WordPress, Shopify, Webflow, Ghost, GitHub or a webhook, and Edge AI to serve clean pages to AI crawlers.
- **Agencies**: a portfolio ranked by risk, white-label shared dashboards and PDF reports, API, MCP server, Looker Studio and webhooks, and a read-only client role for the agency’s customers.
- **Payments**: a free plan, then five plans (Starter to Agency) in USD, EUR or CFA francs, by card with Stripe or prepaid by mobile money with pawaPay.
- **Security**: mandatory second factor for instance admins, organization erasure on request, no tracker before cookie consent on hosted instances, security audit log, signed release images with SBOM and provenance, encrypted off-site backups.

## Install

On an Ubuntu 22.04/24.04 or Debian 12 server, once a version is released:

```bash
curl -fsSLO https://github.com/optimiumnexusllc/mentazia/releases/latest/download/get.sh
less get.sh
sudo bash get.sh
sudo /opt/mentazia/deploy/mentazia.sh go-live
```

Once, after the first release: GitHub creates the four image packages (`mentazia-web`, `-worker`, `-migrate`, `-tools`) as private, so servers cannot pull them. Make each one public (*Packages* → the package → *Package settings* → *Change visibility* → *Public*), or give the server a `read:packages` token ([details, in French](docs/exploitation/livraison.md#une-seule-fois--rendre-les-images-accessibles-au-serveur)).

The operator documentation is in French: [docs/exploitation/](docs/exploitation/installation.md) and [LANCEMENT.md](LANCEMENT.md).

## License

MIT ([LICENSE.md](LICENSE.md)). Mentazia is built from [Elmo](https://github.com/elmohq/elmo), also MIT-licensed; its original documentation is kept in [docs-elmo-README.md](docs-elmo-README.md).

Published by **Optimium Nexus, LLC** · [contact@mentazia.com](mailto:contact@mentazia.com)
