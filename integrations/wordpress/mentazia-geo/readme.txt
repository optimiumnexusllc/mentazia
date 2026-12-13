=== Mentazia GEO ===
Contributors: mentazia
Tags: ai, geo, chatgpt, llms.txt, schema
Requires at least: 6.0
Tested up to: 6.7
Requires PHP: 7.4
Stable tag: 1.3.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Make your site readable and citable by ChatGPT, Gemini, Claude, Perplexity and Google AI.

== Description ==

AI assistants answer your customers' questions by reading the web. If they cannot read your site, they cite your competitors. Mentazia GEO fixes the three technical points they check first, in one click:

* **robots.txt**: explicitly allows the AI answer crawlers (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, PerplexityBot…) and, if you wish, the crawlers that train models (GPTBot, ClaudeBot, Google-Extended…). WordPress's private areas stay closed.
* **llms.txt**: publishes at /llms.txt a summary of your site (name, tagline, main pages and latest articles) in the llmstxt.org format. It updates itself when you publish.
* **IndexNow**: tells Bing (and Yandex, Seznam, Naver) the moment a page is published, updated or removed. ChatGPT and Copilot rely heavily on Bing, so new pages can show up in their answers much sooner. The key and its file are created for you.
* **Canonical address** on a homepage that lists your latest posts (WordPress only adds one to single posts and pages), unless an SEO plugin handles it.
* **Markdown for AI**: each published post and page also exists in Markdown, at its address followed by .md (or ?format=md, or with the header Accept: text/markdown): title, standfirst, content, tables, FAQ, author, update date and canonical address, without menus, scripts, ads or widgets. It is announced with <link rel="alternate" type="text/markdown"> and listed in llms.txt; /llms-full.txt is optional and limited in size. Private, password-protected and noindex content is never served. The settings page measures the weight saved (bytes and estimated tokens).
* **AI traffic** (optional, off by default): records on the server the visits of AI crawlers (GPTBot, ChatGPT-User, ClaudeBot, PerplexityBot…) and of visitors arriving from an AI assistant (ChatGPT, Perplexity, Gemini…), and sends them to Mentazia in batches from WP-Cron, without slowing your pages. No cookie; ordinary visitors are never recorded.
* **Structured data**: adds Organization JSON-LD (name, logo, official profiles) to the homepage. Skipped automatically when Yoast SEO, Rank Math, All in One SEO, SEOPress or The SEO Framework already does it.

Works without an account. Connect it to Mentazia (https://www.mentazia.com) to see your AI visibility score in WordPress and apply the robots.txt rules of your latest audit, refreshed daily.

Nothing is published while the site asks search engines not to index it.

= Français =

Rend votre site lisible et citable par les IA : robots.txt ouvert aux robots des IA, fichier /llms.txt et données structurées Organization. L'interface est en français quand WordPress est en français.

== Installation ==

1. Extensions → Ajouter → Téléverser, choisissez mentazia-geo.zip, puis Activer.
2. Réglages → Mentazia GEO : vérifiez les options (tout est actif par défaut).
3. Facultatif : collez une clé API Mentazia (permission « lecture ») et l'ID de votre marque, puis « Synchroniser maintenant ».

== External services ==

When IndexNow is on (the default), the plugin sends the addresses of the pages you publish, update or remove to the IndexNow API (https://api.indexnow.org/indexnow), which shares them with the participating search engines (Bing, Yandex, Seznam, Naver…). Only page addresses and your site's IndexNow key are sent. Terms: https://www.indexnow.org/terms — You can turn it off in Settings → Mentazia GEO.

When you enter an API key, the plugin calls the Mentazia API (https://app.mentazia.com, or the address you set) once a day and when you click "Synchronize now", to read your brand's latest site audit. It sends your API key and brand ID, nothing about your visitors. Terms: https://app.mentazia.com/legal/terms — Privacy: https://app.mentazia.com/legal/privacy

When AI traffic is on (off by default, it needs a collection key from Mentazia), the plugin sends the Mentazia API (https://app.mentazia.com/api/collect/v1/events, or the address you set) a batch every few minutes describing: requests made by AI crawlers (user agent, page path, HTTP status, response size, time and the crawler's IP address, which Mentazia only uses to check that the crawler really comes from its owner's published network, then discards), and visits arriving from an AI assistant (page path, the assistant's address or utm_source, time). No cookie is set and no identifier, IP address or query string of a human visitor is sent. Terms: https://app.mentazia.com/legal/terms — Privacy: https://app.mentazia.com/legal/privacy

== Frequently Asked Questions ==

= Is serving Markdown to AI crawlers cloaking? =

The Markdown version is the same page in a lighter format: same text, same facts, same date, with a Link: rel="canonical" header pointing to the HTML page. Serving it directly to AI answer crawlers at the page's own address is an option, off by default. Keep it a faithful copy of the page: content shown only to crawlers is cloaking under Google's spam policies. Googlebot, Bingbot and the other search engine crawlers always receive the normal page. Responses carry Vary: Accept (and User-Agent when the option is on) and are marked private, so shared caches do not keep them, and the plugin tells page cache plugins not to store them.

== Changelog ==

= 1.3.0 =
* AI traffic: recognizes every crawler and agent of Mentazia's catalog (Claude-Agent, Google-Agent, Amzn-User, MistralAI-Index, Meta-WebIndexer, Applebot…).
* AI traffic: forwards the HTTP message signature of agents that sign their requests (ChatGPT agent, Google-Agent), so Mentazia can verify them; nothing is sent for other visitors.
* AI traffic: reports the time taken to serve each crawler request.

= 1.2.0 =
* Markdown version of every published post and page, for AI assistants: .md address, ?format=md, Accept: text/markdown, <link rel="alternate">, links in llms.txt.
* Optional /llms-full.txt, limited in size.
* Optional: serve the Markdown version to AI answer crawlers (off by default; never to search engines).
* Measurement of the weight saved (HTML against Markdown) in the settings.
* AI traffic: server-side tracking of AI crawlers and of visits from AI assistants, sent to Mentazia in batches.
* AI traffic: events wait in a small table of their own (created on activation, removed on uninstall), so concurrent requests never lose one, with a cap per visitor address and minute.
* AI traffic: Cloudflare's CF-Connecting-IP is believed only from Cloudflare's own addresses (filter `mentazia_geo_cloudflare_ranges`), and X-Forwarded-For only from a proxy on a private network; otherwise the connection's address is used.
* Markdown and llms-full.txt are always built as an anonymous visitor sees the page, and are never cached for a signed-in user.
* Site verification: publishes the Mentazia verification meta tag on the homepage, needed to link Search Console and Google Analytics.


= 1.1.0 =
* IndexNow: instant notification of new, updated and removed pages.
* Canonical address on a homepage listing the latest posts.

= 1.0.0 =
* First release.
