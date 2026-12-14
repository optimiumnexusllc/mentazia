// What `pnpm check:seo` verifies on each public page, as pure functions over HTML
// so they can be tested without a server. The runner is scripts/check-seo.mjs.

export const LIMITS = { titleMin: 20, titleMax: 65, descriptionMin: 70, descriptionMax: 165 };

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(text) {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
		if (code[0] === "#") {
			const value = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
			return Number.isFinite(value) ? String.fromCodePoint(value) : whole;
		}
		return ENTITIES[code.toLowerCase()] ?? whole;
	});
}

function attributes(tag) {
	const result = {};
	for (const match of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
		const name = match[1].toLowerCase();
		result[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
	}
	return result;
}

function tags(html, name) {
	return [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "gi"))].map((match) => attributes(match[1]));
}

function stripTags(html) {
	return decodeEntities(
		html
			.replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1>/gi, " ")
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " "),
	).trim();
}

/** Everything the checks need from one page's HTML. */
export function parsePage(html) {
	const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? "";
	const body = html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
	const titles = [...head.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)].map((m) => decodeEntities(m[1]).trim());
	const metas = tags(head, "meta");
	const links = tags(head, "link");
	const jsonLd = [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)].map(
		(m) => m[1],
	);
	const visibleBody = body.replace(/<details\b/gi, "<div").replace(/<\/details>/gi, "</div>");
	return {
		lang: html.match(/<html\b[^>]*\blang="([^"]*)"/i)?.[1] ?? null,
		titles,
		metas,
		descriptions: metas.filter((meta) => meta.name === "description").map((meta) => meta.content ?? ""),
		robots: metas.filter((meta) => meta.name === "robots").map((meta) => meta.content ?? ""),
		canonicals: links.filter((link) => link.rel === "canonical").map((link) => link.href),
		alternates: links
			.filter((link) => link.rel === "alternate" && link.hreflang)
			.map((link) => ({ hreflang: link.hreflang, href: link.href })),
		h1Count: (body.match(/<h1\b/gi) ?? []).length,
		images: tags(body, "img"),
		anchors: tags(body, "a")
			.map((anchor) => anchor.href)
			.filter(Boolean),
		jsonLd,
		hasModuleScript: /<script\b[^>]*type="module"/i.test(html),
		interactive: /<(form|input|select|textarea)\b/i.test(body) || /<button\b/i.test(body.replace(/<summary\b[\s\S]*?<\/summary>/gi, "")),
		text: stripTags(visibleBody),
	};
}

const REQUIRED = {
	Organization: ["name", "url"],
	WebSite: ["name", "url"],
	WebPage: ["url", "name"],
	BreadcrumbList: ["itemListElement"],
	FAQPage: ["mainEntity"],
	Question: ["name", "acceptedAnswer"],
	Answer: ["text"],
	DefinedTerm: ["name", "description"],
	DefinedTermSet: ["name", "hasDefinedTerm"],
	Article: ["headline", "datePublished", "author", "publisher"],
	SoftwareApplication: ["name", "applicationCategory", "offers"],
	Offer: ["price", "priceCurrency"],
	AggregateOffer: ["lowPrice", "priceCurrency"],
	Service: ["name", "provider"],
	HowTo: ["name", "step"],
	HowToStep: ["name", "text"],
	ListItem: ["position", "name"],
};

function nodesOf(value, found = []) {
	if (Array.isArray(value)) {
		for (const item of value) nodesOf(item, found);
	} else if (value && typeof value === "object") {
		if (value["@type"]) found.push(value);
		for (const child of Object.values(value)) nodesOf(child, found);
	}
	return found;
}

const isoDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(value);

/** JSON-LD that parses, has a context, the properties each type needs, and says only what the page shows. */
export function checkJsonLd(blocks, visibleText) {
	const errors = [];
	const text = visibleText.replace(/\s+/g, " ");
	for (const raw of blocks) {
		let data;
		try {
			data = JSON.parse(raw);
		} catch (error) {
			errors.push(`JSON-LD illisible : ${error.message}`);
			continue;
		}
		const roots = Array.isArray(data) ? data : [data];
		for (const root of roots) {
			if (root["@context"] !== "https://schema.org" && root["@context"] !== "http://schema.org") {
				errors.push("JSON-LD sans @context schema.org");
			}
		}
		for (const node of nodesOf(data)) {
			const type = Array.isArray(node["@type"]) ? node["@type"][0] : node["@type"];
			for (const property of REQUIRED[type] ?? []) {
				const value = node[property];
				if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) {
					errors.push(`JSON-LD ${type} sans « ${property} »`);
				}
			}
			if (type === "Article") {
				if (!isoDate(node.datePublished)) errors.push("JSON-LD Article : datePublished n’est pas une date ISO");
				if (typeof node.headline === "string" && node.headline.length > 110) {
					errors.push("JSON-LD Article : headline de plus de 110 caractères");
				}
			}
			if (type === "Question" && typeof node.name === "string" && !text.includes(node.name.replace(/\s+/g, " "))) {
				errors.push(`JSON-LD FAQ : question absente de la page (« ${node.name.slice(0, 60)} »)`);
			}
			if (type === "BreadcrumbList") {
				for (const item of node.itemListElement ?? []) {
					if (item.name && !text.includes(item.name)) {
						errors.push(`JSON-LD fil d’Ariane : « ${item.name} » n’est pas affiché sur la page`);
					}
				}
			}
		}
	}
	return errors;
}

const length = (value) => [...value].length;
/** Tags a page must state once: a second one makes search engines and unfurlers pick at random. */
const SINGLE_META = /^(description|robots|og:(?!locale:alternate)|twitter:|article:)/;

/** Checks on one page that need nothing but its HTML and its address. */
export function checkPage(url, page, { staticDelivery = true } = {}) {
	const errors = [];
	if (page.titles.length !== 1) errors.push(`${page.titles.length} balises <title> (une attendue)`);
	const title = page.titles[0] ?? "";
	if (title && (length(title) < LIMITS.titleMin || length(title) > LIMITS.titleMax)) {
		errors.push(`title de ${length(title)} caractères, hors ${LIMITS.titleMin}-${LIMITS.titleMax} (« ${title} »)`);
	}
	if (page.descriptions.length !== 1) errors.push(`${page.descriptions.length} meta description (une attendue)`);
	const description = page.descriptions[0] ?? "";
	if (
		page.descriptions.length === 1 &&
		(length(description) < LIMITS.descriptionMin || length(description) > LIMITS.descriptionMax)
	) {
		errors.push(
			`description de ${length(description)} caractères, hors ${LIMITS.descriptionMin}-${LIMITS.descriptionMax}`,
		);
	}
	if (page.h1Count !== 1) errors.push(`${page.h1Count} titres h1 (un attendu)`);
	if (page.canonicals.length !== 1) errors.push(`${page.canonicals.length} liens canonical (un attendu)`);
	else if (page.canonicals[0] !== url) errors.push(`canonical ${page.canonicals[0]} au lieu de ${url}`);
	if (page.robots.some((content) => /noindex/i.test(content))) errors.push("meta robots noindex sur une page publique");
	for (const image of page.images) {
		if (image.alt === undefined) errors.push(`image sans attribut alt (${image.src ?? "?"})`);
	}
	const seen = new Map();
	for (const meta of page.metas) {
		const key = meta.property ?? meta.name;
		if (!key || !SINGLE_META.test(key)) continue;
		seen.set(key, (seen.get(key) ?? 0) + 1);
	}
	for (const [key, count] of seen) if (count > 1) errors.push(`meta ${key} répétée ${count} fois`);
	for (const key of ["og:title", "og:description", "og:image", "og:url", "twitter:card"]) {
		if (!seen.has(key)) errors.push(`meta ${key} absente`);
	}
	const ogUrl = page.metas.find((meta) => meta.property === "og:url")?.content;
	if (ogUrl && ogUrl !== url) errors.push(`og:url ${ogUrl} au lieu de ${url}`);
	for (const lang of ["fr", "en", "x-default"]) {
		if (page.alternates.filter((alternate) => alternate.hreflang === lang).length !== 1) {
			errors.push(`hreflang ${lang} absent ou répété`);
		}
	}
	if (!page.alternates.some((alternate) => alternate.href === url)) errors.push("aucun hreflang ne désigne la page elle-même");
	if (staticDelivery && page.interactive && !page.hasModuleScript) {
		errors.push("formulaire ou bouton sur une page servie sans JavaScript : ajoutez interactive: true à son head");
	}
	errors.push(...checkJsonLd(page.jsonLd, page.text));
	return errors;
}

/** Hreflang must be reciprocal: if A names B as its other language, B names A back. */
export function checkReciprocity(pages) {
	const errors = [];
	for (const [url, page] of pages) {
		for (const alternate of page.alternates) {
			if (alternate.hreflang === "x-default" || alternate.href === url) continue;
			const target = pages.get(alternate.href);
			if (!target) {
				errors.push([url, `hreflang ${alternate.hreflang} vers ${alternate.href}, page absente du sitemap`]);
			} else if (!target.alternates.some((back) => back.href === url)) {
				errors.push([url, `hreflang ${alternate.hreflang} vers ${alternate.href} non réciproque`]);
			}
		}
		const french = page.alternates.find((alternate) => alternate.hreflang === "fr")?.href;
		const fallback = page.alternates.find((alternate) => alternate.hreflang === "x-default")?.href;
		if (french && fallback && french !== fallback) errors.push([url, "x-default ne désigne pas la page française"]);
	}
	return errors;
}

/** Titles and descriptions must each be unique across the site. */
export function checkDuplicates(pages) {
	const errors = [];
	for (const field of ["titles", "descriptions"]) {
		const owners = new Map();
		for (const [url, page] of pages) {
			const value = page[field][0];
			if (!value) continue;
			owners.set(value, [...(owners.get(value) ?? []), url]);
		}
		for (const [value, urls] of owners) {
			if (urls.length > 1) {
				const label = field === "titles" ? "title" : "description";
				errors.push([urls[0], `${label} identique sur ${urls.length} pages (${urls.join(", ")}) : « ${value.slice(0, 70)} »`]);
			}
		}
	}
	return errors;
}

export function sitemapLocs(xml) {
	return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => decodeEntities(match[1].trim()));
}

/** robots.txt must let crawlers read the site and point at the sitemap. */
export function checkRobots(text, siteUrl) {
	const errors = [];
	if (!text.includes(`Sitemap: ${siteUrl}/sitemap.xml`)) errors.push("robots.txt ne déclare pas le sitemap");
	const groups = text.split(/\n(?=User-agent:)/i);
	for (const group of groups) {
		if (/^User-agent:\s*\*\s*$/im.test(group) && /^Disallow:\s*\/\s*$/im.test(group)) {
			errors.push("robots.txt interdit tout le site à tous les robots");
		}
	}
	return errors;
}

// Static checks on the marketing sources, fast enough for an editor hook: no build, no server.

const LITERAL = String.raw`"((?:[^"\\]|\\.)*)"`;
const PAIR = (field) =>
	new RegExp(String.raw`\b${field}:\s*\{\s*fr:\s*${LITERAL},\s*en:\s*${LITERAL},?\s*\}`, "g");
const unescape = (value) => value.replace(/\\(.)/g, "$1");
const lineOf = (source, index) => source.slice(0, index).split("\n").length;

/** The argument text of each marketingHead( … ) call, with its offset in the file. */
function headCalls(source) {
	const calls = [];
	for (const match of source.matchAll(/\bmarketingHead\(/g)) {
		const start = match.index + match[0].length;
		let depth = 1;
		let index = start;
		while (index < source.length && depth > 0) {
			const char = source[index];
			if (char === '"' || char === "`") index = source.indexOf(char, index + 1);
			else if (char === "(") depth++;
			else if (char === ")") depth--;
			if (index < 0) break;
			index++;
		}
		if (index > start) calls.push({ offset: start, text: source.slice(start, index - 1) });
	}
	return calls;
}

function declarations(files, field) {
	return files.flatMap(({ path, source }) =>
		headCalls(source).flatMap((call) =>
			[...call.text.matchAll(PAIR(field))].flatMap((match) => {
				const line = lineOf(source, call.offset + match.index);
				return [
					{ path, line, locale: "fr", value: unescape(match[1]) },
					{ path, line, locale: "en", value: unescape(match[2]) },
				];
			}),
		),
	);
}

function lengthErrors(items, field, min, max) {
	return items
		.filter((item) => length(item.value) < min || length(item.value) > max)
		.map((item) => ({
			path: item.path,
			line: item.line,
			message: `${field} ${item.locale} de ${length(item.value)} caractères, hors ${min}-${max} : « ${item.value} »`,
		}));
}

function duplicateErrors(items, field) {
	const byValue = new Map();
	for (const item of items) byValue.set(item.value, [...(byValue.get(item.value) ?? []), item]);
	return [...byValue.values()]
		.filter((group) => group.length > 1)
		.flatMap((group) =>
			group.map((item) => ({
				path: item.path,
				line: item.line,
				message: `${field} ${item.locale} identique à ${group
					.filter((other) => other !== item)
					.map((other) => `${other.path}:${other.line}`)
					.join(", ")} : « ${item.value.slice(0, 70)} »`,
			})),
		);
}

function slugErrors(files) {
	const errors = [];
	for (const { path, source } of files) {
		const seen = { fr: new Map(), en: new Map() };
		for (const match of source.matchAll(PAIR("slug"))) {
			const line = lineOf(source, match.index);
			for (const [locale, raw] of [
				["fr", match[1]],
				["en", match[2]],
			]) {
				const slug = unescape(raw);
				if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
					errors.push({ path, line, message: `slug ${locale} « ${slug} » : minuscules, chiffres et tirets seulement` });
				}
				if (seen[locale].has(slug)) {
					errors.push({ path, line, message: `slug ${locale} « ${slug} » déjà utilisé ligne ${seen[locale].get(slug)}` });
				}
				seen[locale].set(slug, line);
			}
		}
		if (path.endsWith("paths.ts")) errors.push(...pathPairErrors(path, source));
	}
	return errors;
}

function pathPairErrors(path, source) {
	const errors = [];
	const seen = new Map();
	const pairs = new RegExp(String.raw`^\s*(\w+):\s*\{\s*fr:\s*${LITERAL},\s*en:\s*${LITERAL}\s*\}`, "gm");
	for (const match of source.matchAll(pairs)) {
		const line = lineOf(source, match.index);
		const [fr, en] = [unescape(match[2]), unescape(match[3])];
		if (!fr.startsWith("/") || fr === "/en" || fr.startsWith("/en/")) {
			errors.push({ path, line, message: `${match[1]} : l’adresse française « ${fr} » doit commencer par / sans /en` });
		}
		if (en !== "/en" && !en.startsWith("/en/")) {
			errors.push({ path, line, message: `${match[1]} : l’adresse anglaise « ${en} » doit commencer par /en` });
		}
		for (const address of [fr, en]) {
			if (seen.has(address)) errors.push({ path, line, message: `adresse « ${address} » déjà utilisée ligne ${seen.get(address)}` });
			seen.set(address, line);
		}
	}
	return errors;
}

/** Errors in the declared titles, descriptions and slugs of the given sources ({ path, source }). */
export function staticContentErrors(files) {
	const titles = declarations(files, "title");
	const descriptions = declarations(files, "description").filter((item) => item.value.length > 0);
	return [
		...lengthErrors(titles, "title", LIMITS.titleMin, LIMITS.titleMax),
		...lengthErrors(descriptions, "description", LIMITS.descriptionMin, LIMITS.descriptionMax),
		...duplicateErrors(titles, "title"),
		...duplicateErrors(descriptions, "description"),
		...slugErrors(files),
	];
}
