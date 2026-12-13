/**
 * Ready-to-use texts of the kit (llms.txt, robots.txt, Wikidata statements,
 * Google Business Profile, press release, review requests, social bios…),
 * written from templates and the brand's facts only. Whatever the facts don't
 * give is a visible "[à compléter : …]" placeholder, never a guess.
 */

import { AI_CRAWLERS } from "../site-audit/crawlers";
import { placesFor } from "./directories";
import { sameAsLinks } from "./jsonld";
import { fact, factsOf, type KitLocale, type KitSignals, type PageKind, pagesOf } from "./signals";

export type Say = (fr: string, en: string) => string;

export function sayer(locale: KitLocale): Say {
	return (fr, en) => (locale === "en" ? en : fr);
}

export function todo(locale: KitLocale, what: string): string {
	return locale === "en" ? `[to complete: ${what}]` : `[à compléter : ${what}]`;
}

export function isPlaceholder(text: string): boolean {
	const lower = text.toLowerCase();
	return lower.includes("[à compléter") || lower.includes("[to complete");
}

type Signals = KitSignals;

function originOf(signals: Pick<KitSignals, "brand">): string {
	try {
		return new URL(signals.brand.website).origin;
	} catch {
		return signals.brand.website;
	}
}

function factOr(signals: Signals, category: string, what: string): string {
	return fact(signals, category)?.value ?? todo(signals.brand.language, what);
}

function summary(signals: Signals, description: string): string {
	const say = sayer(signals.brand.language);
	return (
		description.trim() ||
		todo(
			signals.brand.language,
			say(
				`une phrase qui dit ce que fait ${signals.brand.name}, pour qui et où`,
				`one sentence saying what ${signals.brand.name} does, for whom and where`,
			),
		)
	);
}

// ── llms.txt ───────────────────────────────────────────────────────────────

const LLMS_KEY_KINDS: PageKind[] = [
	"about",
	"pricing",
	"service",
	"product",
	"faq",
	"contact",
	"glossary",
	"comparison",
];
const LLMS_ARTICLES = 10;

function linkLine(url: string, title: string, note = ""): string {
	return `- [${title.trim() || url}](${url})${note ? `: ${note}` : ""}`;
}

/** llms.txt as llmstxt.org describes it: a title, a one-line summary, then sections of links. */
export function buildLlmsTxt(signals: Signals, description: string): string {
	const say = sayer(signals.brand.language);
	const origin = originOf(signals);
	const keyPages = pagesOf(signals, ...LLMS_KEY_KINDS);
	const articles = pagesOf(signals, "article", "blog").slice(0, LLMS_ARTICLES);
	const facts = signals.facts.filter((item) => item.value.trim());
	const sitemap = signals.site?.sitemapUrls.length ? `${origin}/sitemap.xml` : "";
	return [
		`# ${signals.brand.name}`,
		"",
		`> ${summary(signals, description)}`,
		"",
		say(
			`Site officiel de ${signals.brand.name} (${signals.brand.countryName}) : ${origin}/`,
			`Official website of ${signals.brand.name} (${signals.brand.countryName}): ${origin}/`,
		),
		"",
		`## ${say("Pages clés", "Key Pages")}`,
		"",
		linkLine(`${origin}/`, say("Accueil", "Home")),
		...keyPages.map((page) => linkLine(page.url, page.h1[0] ?? page.title, page.metaDescription)),
		...(facts.length
			? [
					"",
					`## ${say("Faits de référence", "Reference Facts")}`,
					"",
					...facts.map((item) => `- ${item.label} : ${item.value}`),
				]
			: []),
		...(articles.length
			? [
					"",
					`## ${say("Guides et articles", "Guides and Articles")}`,
					"",
					...articles.map((page) => linkLine(page.url, page.h1[0] ?? page.title)),
				]
			: []),
		"",
		"## Optional",
		"",
		...(sitemap ? [linkLine(sitemap, say("Plan du site", "Sitemap"))] : []),
		...sameAsLinks(signals).map((link) => linkLine(link, new URL(link).hostname)),
		"",
	].join("\n");
}

// ── robots.txt ─────────────────────────────────────────────────────────────

export const ANSWER_AGENTS = AI_CRAWLERS.filter((crawler) => crawler.role === "answers").map(
	(crawler) => crawler.userAgent,
);

export function buildRobotsTxt(signals: Signals): string {
	const say = sayer(signals.brand.language);
	const origin = originOf(signals);
	return [
		say(
			"# Laisser les moteurs de réponse lire le site pour pouvoir le citer",
			"# Let answer engines read the site so they can cite it",
		),
		...ANSWER_AGENTS.flatMap((agent) => [`User-agent: ${agent}`, "Allow: /", ""]),
		"User-agent: *",
		"Allow: /",
		"",
		`Sitemap: ${origin}/sitemap.xml`,
		"",
	].join("\n");
}

// ── Wikidata ───────────────────────────────────────────────────────────────

const WIKIDATA_COUNTRIES: Record<string, string> = {
	CI: "Q1008",
	SN: "Q1041",
	CM: "Q1009",
	BJ: "Q962",
	TG: "Q945",
	BF: "Q965",
	ML: "Q912",
	NE: "Q1032",
	GN: "Q1006",
	GA: "Q1000",
	CG: "Q971",
	CD: "Q974",
	MG: "Q1019",
	MA: "Q1028",
	TN: "Q948",
	FR: "Q142",
	BE: "Q31",
	CH: "Q39",
	CA: "Q16",
	US: "Q30",
};
/** "business" (Q4830453): the generic class; the customer can choose a narrower one. */
const BUSINESS_CLASS = "Q4830453";
const YEAR_DIGITS = 4;
const YEAR_MIN = 1800;
const YEAR_MAX = 2100;

/** The first plausible four-digit year in a text ("fondée en 2015" → 2015). */
export function yearIn(text: string): number | null {
	const chars = [...text];
	const starts = chars.map((_, index) => index).filter((index) => index + YEAR_DIGITS <= chars.length);
	const year = starts
		.map((index) => chars.slice(index, index + YEAR_DIGITS).join(""))
		.find((candidate, index) => {
			const before = chars[starts[index] - 1] ?? " ";
			const after = chars[starts[index] + YEAR_DIGITS] ?? " ";
			const isDigit = (char: string) => char >= "0" && char <= "9";
			return [...candidate].every(isDigit) && !isDigit(before) && !isDigit(after);
		});
	const value = year ? Number(year) : Number.NaN;
	return value >= YEAR_MIN && value <= YEAR_MAX ? value : null;
}

function quoted(text: string): string {
	return `"${text.split('"').join("'")}"`;
}

/** A QuickStatements (v1) batch creating the brand's item, each claim sourced by its official site. Never sent automatically. */
export function buildQuickStatements(signals: Signals): string {
	const language = signals.brand.language;
	const site = `${originOf(signals)}/`;
	const source = `\tS854\t${quoted(site)}`;
	const country = WIKIDATA_COUNTRIES[signals.brand.country];
	const legal = fact(signals, "legal-name");
	const founded = fact(signals, "founded");
	const year = founded ? yearIn(founded.value) : null;
	const lines = [
		"CREATE",
		`LAST\tL${language}\t${quoted(signals.brand.name)}`,
		...signals.brand.aliases.map((alias) => `LAST\tA${language}\t${quoted(alias)}`),
		`LAST\tP31\t${BUSINESS_CLASS}`,
		`LAST\tP856\t${quoted(site)}`,
		...(country ? [`LAST\tP17\t${country}${source}`] : []),
		...(legal ? [`LAST\tP1448\t${language}:${quoted(legal.value)}${source}`] : []),
		...(year ? [`LAST\tP571\t+${year}-00-00T00:00:00Z/9${source}`] : []),
	];
	return `${lines.join("\n")}\n`;
}

// ── Google Business Profile ────────────────────────────────────────────────

const GBP_DESCRIPTION_MAX = 750;

export function buildGbpGuide(signals: Signals, description: string): string {
	const say = sayer(signals.brand.language);
	const locale = signals.brand.language;
	const services = factsOf(signals, "product").map((item) => `- ${item.value}`);
	return [
		`# ${say("Fiche Google Business Profile", "Google Business Profile")} — ${signals.brand.name}`,
		"",
		say(
			"À créer ou revendiquer sur https://business.google.com, puis à recopier à l’identique sur Bing Places et Apple Business Connect.",
			"Create or claim it at https://business.google.com, then copy it as is to Bing Places and Apple Business Connect.",
		),
		"",
		`## ${say("Nom", "Name")}`,
		"",
		say(
			`${signals.brand.name} (le nom réel, sans mot-clé ajouté : Google l’interdit).`,
			`${signals.brand.name} (the real name, no added keywords: Google forbids it).`,
		),
		"",
		`## ${say("Catégorie principale et secondaires", "Primary and Secondary Categories")}`,
		"",
		todo(
			locale,
			say(
				"choisir dans la liste de Google la catégorie la plus précise de votre activité, puis 2 à 4 secondaires",
				"pick Google's most precise category for your business, then 2 to 4 secondary ones",
			),
		),
		"",
		`## ${say("Description (750 caractères au plus)", "Description (750 Characters Max)")}`,
		"",
		summary(signals, description).slice(0, GBP_DESCRIPTION_MAX),
		"",
		`## ${say("Coordonnées", "Contact Details")}`,
		"",
		`- ${say("Adresse", "Address")} : ${factOr(signals, "address", say("adresse exacte", "exact address"))}`,
		`- ${say("Téléphone", "Phone")} : ${factOr(signals, "phone", say("téléphone", "phone"))}`,
		`- ${say("Site", "Website")} : ${originOf(signals)}/`,
		`- ${say("Horaires", "Hours")} : ${factOr(signals, "hours", say("horaires d’ouverture", "opening hours"))}`,
		`- ${say("Zone desservie", "Service Area")} : ${
			factsOf(signals, "service-area")
				.map((item) => item.value)
				.join(", ") || todo(locale, say("villes ou quartiers", "cities or areas"))
		}`,
		"",
		`## ${say("Produits et services", "Products and Services")}`,
		"",
		...(services.length ? services : [todo(locale, say("vos offres principales", "your main offers"))]),
		"",
		`## ${say("À faire ensuite", "Next Steps")}`,
		"",
		say(
			"- Ajouter au moins 10 photos réelles (devanture, équipe, produits).\n- Publier une actualité par mois.\n- Répondre à chaque avis, positif ou négatif.",
			"- Add at least 10 real photos (storefront, team, products).\n- Post an update every month.\n- Reply to every review, positive or negative.",
		),
		"",
	].join("\n");
}

// ── Directories pack ───────────────────────────────────────────────────────

const CSV_SEPARATOR = ";";

function csvCell(value: string): string {
	return `"${value.split('"').join('""')}"`;
}

/** The NAP block to copy identically everywhere, and the list of places as a spreadsheet. */
export function buildDirectoriesPack(signals: Signals, description: string): { guide: string; csv: string } {
	const say = sayer(signals.brand.language);
	const locale = signals.brand.language;
	const places = placesFor(signals);
	const nap = [
		`${say("Nom", "Name")} : ${signals.brand.name}`,
		`${say("Adresse", "Address")} : ${factOr(signals, "address", say("adresse exacte", "exact address"))}`,
		`${say("Téléphone", "Phone")} : ${factOr(signals, "phone", say("téléphone au format international", "phone in international format"))}`,
		`${say("Site", "Website")} : ${originOf(signals)}/`,
		`${say("Horaires", "Hours")} : ${factOr(signals, "hours", say("horaires", "hours"))}`,
	];
	const guide = [
		`# ${say("Pack annuaires", "Directory Pack")} — ${signals.brand.name}`,
		"",
		say(
			"Les IA recoupent votre nom, votre adresse et votre téléphone (NAP) d’un site à l’autre. Copiez exactement ce bloc partout, au caractère près.",
			"AI cross-checks your name, address and phone (NAP) across sites. Copy this block exactly everywhere, character for character.",
		),
		"",
		"```",
		...nap,
		"```",
		"",
		`## ${say("Description courte", "Short Description")}`,
		"",
		summary(signals, description),
		"",
		`## ${say("Où vous inscrire, par ordre de priorité", "Where to Get Listed, by Priority")}`,
		"",
		...places.map((place) => `- **${place.domain}** (${place.kind}) — ${place.why[locale]}`),
		"",
	].join("\n");
	const header = [say("Site", "Site"), say("Type", "Kind"), say("Citations IA", "AI Citations"), say("Fait", "Done")];
	const rows = places.map((place) => [place.domain, place.kind, String(place.citations ?? ""), ""]);
	const csv = [header, ...rows].map((row) => row.map(csvCell).join(CSV_SEPARATOR)).join("\n");
	return { guide, csv: `${csv}\n` };
}

// ── Press ──────────────────────────────────────────────────────────────────

function factLines(signals: Signals): string[] {
	return signals.facts.filter((item) => item.value.trim()).map((item) => `- ${item.label} : ${item.value}`);
}

export function buildPressRelease(signals: Signals, description: string): string {
	const say = sayer(signals.brand.language);
	const locale = signals.brand.language;
	const city = signals.profile.city || todo(locale, say("ville", "city"));
	return [
		`# ${todo(locale, say("titre factuel de l’annonce", "factual headline of the announcement"))}`,
		"",
		`**${city}, ${todo(locale, say("date", "date"))}** — ${signals.brand.name} ${todo(locale, say("annonce… (qui, quoi, quand, où, pourquoi, en deux phrases)", "announces… (who, what, when, where, why, in two sentences)"))}`,
		"",
		todo(
			locale,
			say(
				"deuxième paragraphe : les détails et un chiffre vérifiable avec sa source",
				"second paragraph: details and one verifiable figure with its source",
			),
		),
		"",
		`> ${todo(locale, say("citation d’un dirigeant, avec son nom et sa fonction", "a quote from an executive, with name and title"))}`,
		"",
		`## ${say("À propos de", "About")} ${signals.brand.name}`,
		"",
		summary(signals, description),
		"",
		...factLines(signals),
		"",
		`## ${say("Contact presse", "Press Contact")}`,
		"",
		`${todo(locale, say("nom, e-mail, téléphone", "name, e-mail, phone"))}`,
		`${say("Site", "Website")} : ${originOf(signals)}/`,
		"",
	].join("\n");
}

export function buildJournalistPitch(signals: Signals): string {
	const say = sayer(signals.brand.language);
	const locale = signals.brand.language;
	const media = placesFor(signals)
		.filter((place) => place.kind === "press")
		.map(
			(place) =>
				`- ${place.domain}${place.citations ? say(` (cité ${place.citations} fois par les IA)`, ` (cited ${place.citations} times by AI)`) : ""}`,
		);
	return [
		`# ${say("Pitch journaliste", "Journalist Pitch")} — ${signals.brand.name}`,
		"",
		`**${say("Objet", "Subject")} :** ${todo(locale, say("l’angle en moins de 10 mots", "the angle in under 10 words"))}`,
		"",
		say("Bonjour [prénom],", "Hello [first name],"),
		"",
		say(
			`J’ai lu votre article sur ${todo(locale, "sujet")}. ${signals.brand.name} ${todo(locale, "ce qui est nouveau et pourquoi cela intéresse vos lecteurs")}.`,
			`I read your piece on ${todo(locale, "topic")}. ${signals.brand.name} ${todo(locale, "what is new and why your readers care")}.`,
		),
		"",
		say(
			"Je peux vous envoyer les chiffres sourcés et mettre en relation avec notre dirigeant pour une interview. Le communiqué complet est joint.",
			"I can send the sourced figures and set up an interview with our executive. The full release is attached.",
		),
		"",
		say("Bien à vous,", "Best regards,"),
		todo(locale, say("signature", "signature")),
		"",
		`## ${say("Médias à contacter en premier (cités par les IA)", "Media to Pitch First (Cited by AI)")}`,
		"",
		...(media.length ? media : [todo(locale, say("médias de votre secteur", "media in your sector"))]),
		"",
	].join("\n");
}

// ── Reviews ────────────────────────────────────────────────────────────────

export function buildReviewRequests(signals: Signals): string {
	const say = sayer(signals.brand.language);
	const link =
		signals.profile.gbpUrl ||
		todo(
			signals.brand.language,
			say(
				"lien d’avis Google (« Demander des avis » dans la fiche)",
				"Google review link (“Ask for reviews” in the profile)",
			),
		);
	const name = signals.brand.name;
	return [
		`# ${say("Demandes d’avis", "Review Requests")} — ${name}`,
		"",
		say(
			"Demandez un avis à chaque client satisfait, sans contrepartie ni filtrage : Google interdit d’offrir une récompense ou de ne solliciter que les clients contents.",
			"Ask every customer for a review, with no reward and no filtering: Google forbids incentives and asking only happy customers.",
		),
		"",
		"## E-mail",
		"",
		`**${say("Objet", "Subject")} :** ${say(`Votre avis sur ${name}`, `Your feedback on ${name}`)}`,
		"",
		say(
			`Bonjour [prénom],\n\nMerci d’avoir fait confiance à ${name}. Votre avis aide d’autres clients à nous trouver : pourriez-vous prendre une minute pour le partager ?\n\n${link}\n\nMerci beaucoup,\n[signature]`,
			`Hello [first name],\n\nThank you for choosing ${name}. Your feedback helps other customers find us: could you take a minute to share it?\n\n${link}\n\nMany thanks,\n[signature]`,
		),
		"",
		"## SMS",
		"",
		say(
			`${name} : merci pour votre confiance ! Votre avis en 1 minute : ${link}`,
			`${name}: thanks for your trust! Share your feedback in 1 minute: ${link}`,
		),
		"",
		"## WhatsApp",
		"",
		say(
			`Bonjour [prénom] 👋 Merci d’avoir choisi ${name}. Si vous avez un instant, votre avis nous aide beaucoup : ${link}`,
			`Hello [first name] 👋 Thanks for choosing ${name}. If you have a moment, your feedback helps a lot: ${link}`,
		),
		"",
	].join("\n");
}

// ── Social bios ────────────────────────────────────────────────────────────

/** Each network's bio limit, in characters. */
const BIO_LIMITS = {
	Instagram: 150,
	"X (Twitter)": 160,
	TikTok: 80,
	Facebook: 255,
	LinkedIn: 2000,
	YouTube: 1000,
} as const;

export function buildSocialBios(signals: Signals, description: string): string {
	const say = sayer(signals.brand.language);
	const base = summary(signals, description);
	const site = `${originOf(signals)}/`;
	const area = factsOf(signals, "service-area")
		.map((item) => item.value)
		.join(", ");
	return [
		`# ${say("Bios réseaux sociaux", "Social Media Bios")} — ${signals.brand.name}`,
		"",
		say(
			"La même description, le même nom et le même lien partout : les IA relient ces profils à votre site quand ils disent la même chose. Ajoutez ensuite chaque profil aux « sameAs » de vos données structurées.",
			"The same description, name and link everywhere: AI ties these profiles to your site when they say the same thing. Then add each profile to the “sameAs” of your structured data.",
		),
		"",
		...Object.entries(BIO_LIMITS).flatMap(([network, limit]) => {
			const text = `${base}${area ? ` — ${area}` : ""}`;
			const fits = text.length <= limit;
			return [
				`## ${network} (${limit} ${say("caractères", "characters")})`,
				"",
				fits
					? text
					: `${todo(signals.brand.language, say(`raccourcir à ${limit} caractères`, `shorten to ${limit} characters`))} ${text}`,
				"",
				`${say("Lien", "Link")} : ${site}`,
				"",
			];
		}),
	].join("\n");
}

// ── Outreach ───────────────────────────────────────────────────────────────

export function buildOutreach(
	signals: Signals,
	pages: readonly { url: string; competitors: string[]; verdict: string }[],
): string {
	const say = sayer(signals.brand.language);
	const name = signals.brand.name;
	const site = `${originOf(signals)}/`;
	return [
		`# ${say("Demandes de mention et de lien", "Mention and Link Requests")} — ${name}`,
		"",
		say(
			"Ces pages sont citées par les IA quand elles répondent à vos questions. Contactez leur auteur avec un apport réel (information à jour, donnée, expertise), jamais contre paiement caché.",
			"AI cites these pages when answering your questions. Contact their author with real value (up-to-date information, data, expertise), never for hidden payment.",
		),
		"",
		...pages.flatMap((page) => [
			`## ${page.url}`,
			"",
			page.verdict === "mention"
				? say(
						`Bonjour,\n\nMerci de citer ${name} dans votre page. Pourriez-vous ajouter un lien vers notre site officiel (${site}) pour que vos lecteurs nous trouvent directement ?\n\nBien à vous,\n[signature]`,
						`Hello,\n\nThank you for mentioning ${name} on your page. Could you add a link to our official site (${site}) so your readers can find us directly?\n\nBest regards,\n[signature]`,
					)
				: say(
						`Bonjour,\n\nVotre page présente ${page.competitors.join(", ") || "des acteurs de notre secteur"}. ${name} ${todo("fr", "ce que vous apportez de différent, en une phrase")}. Seriez-vous d’accord pour nous ajouter ? Nous pouvons fournir les informations vérifiées.\n\nBien à vous,\n[signature]`,
						`Hello,\n\nYour page features ${page.competitors.join(", ") || "players in our sector"}. ${name} ${todo("en", "what you bring that is different, in one sentence")}. Would you consider adding us? We can provide verified information.\n\nBest regards,\n[signature]`,
					),
			"",
		]),
	].join("\n");
}

export function buildCorrectionRequests(signals: Signals): string {
	const say = sayer(signals.brand.language);
	const name = signals.brand.name;
	return [
		`# ${say("Demandes de correction", "Correction Requests")} — ${name}`,
		"",
		...signals.accuracyErrors.flatMap((error) => {
			const source = error.sources[0]?.domain ?? say("votre site et vos fiches", "your site and listings");
			return [
				`## ${error.factLabel} — ${source}`,
				"",
				say(
					`Les IA disent « ${error.stated} » au lieu de « ${error.expected} » (${error.occurrences} réponse(s)).`,
					`AI says “${error.stated}” instead of “${error.expected}” (${error.occurrences} answer(s)).`,
				),
				"",
				say(
					`Bonjour,\n\nVotre page indique « ${error.stated} » pour ${name}. L’information exacte est « ${error.expected} » (source : ${originOf(signals)}/). Pourriez-vous la corriger ?\n\nMerci,\n[signature]`,
					`Hello,\n\nYour page states “${error.stated}” for ${name}. The correct information is “${error.expected}” (source: ${originOf(signals)}/). Could you correct it?\n\nThank you,\n[signature]`,
				),
				"",
			];
		}),
	].join("\n");
}

export function buildOpenGraph(signals: Signals, title: string, description: string): string {
	const escapeAttribute = (text: string) =>
		text.split("&").join("&amp;").split('"').join("&quot;").split("<").join("&lt;");
	return [
		`<meta property="og:type" content="website">`,
		`<meta property="og:site_name" content="${escapeAttribute(signals.brand.name)}">`,
		`<meta property="og:title" content="${escapeAttribute(title)}">`,
		`<meta property="og:description" content="${escapeAttribute(description)}">`,
		`<meta property="og:url" content="${escapeAttribute(`${originOf(signals)}/`)}">`,
		`<meta property="og:image" content="${escapeAttribute(`${originOf(signals)}/`)}${todo(signals.brand.language, "image-1200x630.jpg")}">`,
		"",
	].join("\n");
}
