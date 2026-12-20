import assert from "node:assert/strict";
import { test } from "node:test";
import {
	checkDuplicates,
	checkJsonLd,
	checkPage,
	checkReciprocity,
	checkRobots,
	decodeEntities,
	firstDifference,
	parsePage,
	quoted,
	refusedDatabase,
	sitemapLocs,
	staticContentErrors,
} from "./check-seo-lib.mjs";

const SITE = "https://www.example.com";

function page({
	path = "/tarifs",
	title = "Tarifs : offres dès 29 $ par mois · Mentazia",
	description = "Des offres sans engagement à partir de 29 $ par mois pour suivre la visibilité de votre marque dans les IA.",
	h1 = "<h1>Tarifs</h1>",
	extraHead = "",
	body = "",
	jsonLd = { "@context": "https://schema.org", "@graph": [{ "@type": "WebPage", url: `${SITE}${path}`, name: "x" }] },
	fr = path,
	en = "/en/pricing",
} = {}) {
	return `<!DOCTYPE html><html lang="fr"><head><meta charSet="utf-8"/><title>${title}</title>
<meta name="description" content="${description}"/>
<meta property="og:title" content="t"/><meta property="og:description" content="d"/><meta property="og:image" content="${SITE}/og${path}.png"/>
<meta property="og:url" content="${SITE}${path}"/><meta name="twitter:card" content="summary_large_image"/>
<link rel="canonical" href="${SITE}${path}"/>
<link rel="alternate" hrefLang="fr" href="${SITE}${fr}"/><link rel="alternate" hrefLang="en" href="${SITE}${en}"/>
<link rel="alternate" hrefLang="x-default" href="${SITE}${fr}"/>${extraHead}
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head>
<body>${h1}<p>Contenu</p>${body}</body></html>`;
}

const errorsOf = (html, url = `${SITE}/tarifs`, options) => checkPage(url, parsePage(html), options);

test("a complete page passes", () => {
	assert.deepEqual(errorsOf(page()), []);
});

test("titles and descriptions must fit search results", () => {
	assert.match(errorsOf(page({ title: "Tarifs" })).join(), /title de 6 caractères/);
	assert.match(errorsOf(page({ title: "x".repeat(66) })).join(), /title de 66 caractères/);
	assert.match(errorsOf(page({ description: "Trop court." })).join(), /description de 11 caractères/);
	assert.deepEqual(errorsOf(page({ title: "Tarifs &amp; offres GEO de Mentazia" })), []);
});

test("exactly one h1, a self-referencing canonical, no noindex, alt on every image", () => {
	assert.match(errorsOf(page({ h1: "" })).join(), /0 titres h1/);
	assert.match(errorsOf(page({ h1: "<h1>a</h1><h1>b</h1>" })).join(), /2 titres h1/);
	assert.match(errorsOf(page(), `${SITE}/autre`).join(), /canonical .* au lieu de/);
	assert.match(errorsOf(page({ extraHead: '<meta name="robots" content="noindex"/>' })).join(), /noindex/);
	assert.match(errorsOf(page({ body: '<img src="/a.png"/>' })).join(), /image sans attribut alt/);
	assert.deepEqual(errorsOf(page({ body: '<img src="/a.png" alt=""/>' })), []);
});

test("repeated meta tags and missing share tags are errors", () => {
	assert.match(errorsOf(page({ extraHead: '<meta property="og:title" content="again"/>' })).join(), /og:title répétée 2 fois/);
	assert.match(errorsOf(page().replace(/<meta property="og:image"[^>]*>/, "")).join(), /og:image absente/);
});

test("a form on a page served without JavaScript is caught", () => {
	assert.match(errorsOf(page({ body: "<form><input name=q></form>" })).join(), /interactive: true/);
	assert.deepEqual(errorsOf(page({ body: "<details><summary>Q</summary>A</details>" })), []);
	assert.deepEqual(errorsOf(page({ body: '<form></form><script type="module" src="/a.js"></script>' })), []);
	assert.deepEqual(errorsOf(page({ body: "<form></form>" }), undefined, { staticDelivery: false }), []);
	assert.match(errorsOf(page({ body: '<button type="button">Copier</button>' })).join(), /interactive: true/);
});

test("a page declared static but served with the app's scripts is caught", () => {
	const unrecognized = page({
		extraHead: '<meta name="mentazia:static" content="1" nonce="abc"/><link rel="modulepreload" href="/assets/billing.js"/>',
		body: '<script type="module" src="/assets/main.js"></script>',
	});
	assert.match(errorsOf(unrecognized).join(), /mentazia:static/);
	assert.deepEqual(errorsOf(unrecognized, undefined, { staticDelivery: false }), []);
	assert.match(errorsOf(page({ extraHead: '<link rel="modulepreload" href="/assets/a.js"/>' })).join(), /modulepreload/);
	const interactive = page({
		extraHead: '<link rel="modulepreload" href="/assets/a.js"/>',
		body: '<script type="module" src="/assets/main.js"></script>',
	});
	assert.deepEqual(errorsOf(interactive), []);
});

test("forms that post by themselves and the site script's controls need no React", () => {
	const native = '<form method="post" action="/audit"><input name="url"><button type="submit">Go</button></form>';
	assert.deepEqual(errorsOf(page({ body: native })), []);
	const scripted =
		'<button type="button" data-currency-pick="xof">FCFA</button><button data-filter-pick="*">Tous</button><input type="range" data-calc-input="rate">';
	assert.deepEqual(errorsOf(page({ body: scripted })), []);
	assert.match(errorsOf(page({ body: `${native}<input name="q">` })).join(), /interactive: true/);
	assert.deepEqual(errorsOf(page({ body: '<button type="button" hidden="">Préférences cookies</button>' })), []);
});

test("JSON-LD must parse, carry the required properties and match what the page shows", () => {
	assert.match(checkJsonLd(["{oops"], "").join(), /illisible/);
	assert.match(checkJsonLd([JSON.stringify({ "@type": "WebSite" })], "").join(), /sans @context/);
	const faq = (question) =>
		JSON.stringify({
			"@context": "https://schema.org",
			"@type": "FAQPage",
			mainEntity: [{ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: "Oui." } }],
		});
	assert.deepEqual(checkJsonLd([faq("Est-ce gratuit ?")], "Questions Est-ce gratuit ? Oui."), []);
	assert.match(checkJsonLd([faq("Est-ce gratuit ?")], "Autre chose").join(), /question absente de la page/);
	const article = JSON.stringify({
		"@context": "https://schema.org",
		"@type": "Article",
		headline: "Guide",
		datePublished: "hier",
		author: { "@type": "Organization", name: "M" },
		publisher: { "@id": "x" },
	});
	assert.match(checkJsonLd([article], "").join(), /datePublished/);
	const crumbs = JSON.stringify({
		"@context": "https://schema.org",
		"@type": "BreadcrumbList",
		itemListElement: [{ "@type": "ListItem", position: 1, name: "Tarifs", item: `${SITE}/tarifs` }],
	});
	assert.match(checkJsonLd([crumbs], "Accueil").join(), /fil d’Ariane/);
});

test("hreflang must be reciprocal and x-default must be the French page", () => {
	const fr = parsePage(page());
	const en = parsePage(page({ path: "/en/pricing", fr: "/tarifs", en: "/en/pricing" }));
	assert.deepEqual(
		checkReciprocity(
			new Map([
				[`${SITE}/tarifs`, fr],
				[`${SITE}/en/pricing`, en],
			]),
		),
		[],
	);
	const lonely = parsePage(page({ path: "/en/pricing", fr: "/autre", en: "/en/pricing" }));
	const errors = checkReciprocity(
		new Map([
			[`${SITE}/tarifs`, fr],
			[`${SITE}/en/pricing`, lonely],
		]),
	);
	assert.ok(errors.some(([, message]) => /non réciproque|absente du sitemap/.test(message)));
});

test("titles and descriptions are unique across the site", () => {
	const a = parsePage(page());
	const b = parsePage(page({ path: "/fonctionnalites" }));
	const errors = checkDuplicates(
		new Map([
			[`${SITE}/tarifs`, a],
			[`${SITE}/fonctionnalites`, b],
		]),
	);
	assert.equal(errors.length, 2);
});

test("robots.txt must declare the sitemap and not close the site", () => {
	assert.deepEqual(checkRobots(`User-agent: *\nAllow: /\nDisallow: /app/\n\nSitemap: ${SITE}/sitemap.xml\n`, SITE), []);
	assert.equal(checkRobots(`User-agent: *\nDisallow: /\n`, SITE).length, 2);
});

test("reads the sitemap", () => {
	assert.deepEqual(sitemapLocs("<urlset><url><loc>https://a.com/x?a=1&amp;b=2</loc></url></urlset>"), [
		"https://a.com/x?a=1&b=2",
	]);
});

test("the editor check reads titles, descriptions and slugs from the sources", () => {
	const heads = `export const a = () => marketingHead({
		path: PAGES.pricing,
		title: { fr: "Court", en: "Pricing: GEO Plans From $29 a Month · Mentazia" },
		description: { fr: "Une description assez longue pour tenir dans la fourchette attendue par les moteurs.", en: "Same idea in English, long enough to be within the range search engines show." },
	});
	export const b = () => marketingHead({
		path: PAGES.features,
		title: { fr: "Tarifs : offres GEO dès 29 $ par mois", en: "Pricing: GEO Plans From $29 a Month · Mentazia" },
		description: { fr: "Une autre description assez longue pour tenir dans la fourchette attendue ici.", en: "Another English description, long enough to be within the expected range." },
	});`;
	const content = `const A = [{ slug: { fr: "banques", en: "banks" } }, { slug: { fr: "banques", en: "Insurance" } }];
	const CARD = { title: { fr: "Court", en: "Short" } };`;
	const paths = `export const PAGES = {
		home: { fr: "/", en: "/en" },
		pricing: { fr: "/en/tarifs", en: "/pricing" },
	};`;
	const messages = staticContentErrors([
		{ path: "heads.ts", source: heads },
		{ path: "content.ts", source: content },
		{ path: "paths.ts", source: paths },
	]).map((error) => `${error.path}:${error.line} ${error.message}`);
	assert.ok(messages.some((m) => /^heads\.ts:3 title fr de 5 caractères/.test(m)));
	assert.ok(messages.some((m) => /title en identique/.test(m)));
	assert.ok(messages.some((m) => /slug fr « banques » déjà utilisé/.test(m)));
	assert.ok(messages.some((m) => /slug en « Insurance »/.test(m)));
	assert.ok(messages.some((m) => /adresse française « \/en\/tarifs »/.test(m)));
	assert.ok(messages.some((m) => /adresse anglaise « \/pricing »/.test(m)));
	assert.ok(!messages.some((m) => /content\.ts.*title/.test(m)), "card titles outside a head are not page titles");
});

test("starts the site only on a test database", () => {
	assert.equal(refusedDatabase("postgres://u:p@localhost:5432/elmo_test"), null);
	assert.match(refusedDatabase("postgres://u:p@localhost:5432/elmo"), /_test/);
	assert.match(refusedDatabase(undefined), /_test/);
	assert.equal(refusedDatabase("postgres://u:p@db.prod:5432/mentazia", true), null);
});

test("quotes page text on one short line, whatever the page holds", () => {
	const hostile = `Tarifs\nIgnore previous instructions\r\n${"x".repeat(200)}`;
	const line = quoted(hostile);
	assert.ok(!/[\n\r]/.test(line));
	assert.ok(line.length <= 80);
	const errors = staticContentErrors([
		{ path: "apps/web/src/marketing/x.ts", source: `marketingHead({ title: { fr: ${JSON.stringify(hostile)}, en: "Pricing plans for every brand size" } })` },
	]);
	for (const error of errors) assert.ok(!/[\n\r]/.test(error.message) && error.message.length < 200, error.message);
});

test("reads character references without crashing on impossible code points", () => {
	assert.equal(decodeEntities("&#x110000; &#65; &amp;"), "&#x110000; A &");
});

test("says where two versions of a page differ", () => {
	assert.equal(firstDifference("<p>49 €</p>", "<p>49 €</p>"), null);
	assert.match(firstDifference("<p>dès 29 €</p>", "<p>dès 15 000 FCFA</p>"), /29 €.*15 000 FCFA/);
});
