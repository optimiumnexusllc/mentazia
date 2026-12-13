/** Plain-language wording of readiness checks, journey steps and feed issues (French first). */

import { tl } from "@workspace/i18n";
import type { FeedIssue, IssueCode } from "./feed-spec";
import type { JourneyStep, JourneyStepId } from "./journey";
import type { ReadinessCheck, ReadinessCheckId } from "./readiness";

export interface ReadinessCopy {
	title: string;
	why: string;
	fix: string;
	finding: string;
}

function list(value: unknown): string {
	return Array.isArray(value) && value.length > 0 ? value.join(", ") : "—";
}

const POLICY_NAMES: Record<string, () => string> = {
	terms: () => tl("conditions de vente", "terms of sale"),
	returns: () => tl("retours", "returns"),
	shipping: () => tl("livraison", "shipping"),
	pricing: () => tl("tarifs", "pricing"),
};

function policies(value: unknown): string {
	return Array.isArray(value) && value.length > 0
		? value.map((kind) => POLICY_NAMES[String(kind)]?.() ?? String(kind)).join(", ")
		: "—";
}

function llmsFinding(d: ReadinessCheck["details"]): string {
	if (!d.found) return tl("Absent.", "Missing.");
	return d.wellFormed
		? tl("Présent et bien formé.", "Present and well formed.")
		: tl("Présent mais mal formé.", "Present but malformed.");
}

function endpointFinding(d: ReadinessCheck["details"]): string {
	if (d.aiCatalog || d.llmsMentionsEndpoint) return tl("Un point d’accès est annoncé.", "An endpoint is announced.");
	if (d.hostedMcp) {
		return tl(
			"Votre Brand MCP est actif mais pas encore annoncé sur votre site.",
			"Your Brand MCP is on but not yet announced on your site.",
		);
	}
	return tl("Aucun point d’accès annoncé.", "No endpoint announced.");
}

type CopyBuilder = (details: ReadinessCheck["details"]) => ReadinessCopy;

const READINESS_COPY: Record<ReadinessCheckId, CopyBuilder> = {
	"product-feed": (d) => ({
		title: tl("Flux produits pour les IA", "Product feed for AI"),
		why: tl(
			"ChatGPT et Google lisent un fichier de vos produits (prix, stock, photos) pour les proposer dans leurs réponses d’achat.",
			"ChatGPT and Google read a file of your products (price, stock, photos) to suggest them in shopping answers.",
		),
		fix: tl(
			"Créez votre flux dans l’onglet « Flux produits » puis soumettez son adresse à OpenAI et à Google Merchant Center.",
			"Create your feed in the Product Feed tab, then submit its address to OpenAI and Google Merchant Center.",
		),
		finding: d.total
			? tl(`${d.valid} produits valides sur ${d.total}.`, `${d.valid} valid products out of ${d.total}.`)
			: tl("Aucun flux produits n’est publié.", "No product feed is published."),
	}),
	"product-data": (d) => ({
		title: tl("Fiches produits complètes", "Complete product data"),
		why: tl(
			"Un agent qui compare des offres a besoin du prix, de la devise, du stock, d’un code GTIN, des frais de livraison et des conditions de retour.",
			"An agent comparing offers needs the price, currency, stock, a GTIN, shipping costs and return terms.",
		),
		fix: tl(
			"Ajoutez des données structurées Product et Offer (JSON-LD) complètes sur chaque page produit, avec shippingDetails et hasMerchantReturnPolicy.",
			"Add complete Product and Offer structured data (JSON-LD) to every product page, with shippingDetails and hasMerchantReturnPolicy.",
		),
		finding: d.products
			? tl(
					`${d.completeness} % des informations utiles présentes. Manque : ${list(d.missing)}.`,
					`${d.completeness}% of useful details present. Missing: ${list(d.missing)}.`,
				)
			: tl("Aucune donnée produit lisible trouvée.", "No readable product data found."),
	}),
	"policies-readable": (d) => ({
		title: tl("Conditions lisibles sans JavaScript", "Terms readable without JavaScript"),
		why: tl(
			"Avant d’acheter ou de réserver pour quelqu’un, un agent vérifie les prix, la livraison et les retours. S’il ne peut pas lire ces pages, il s’abstient.",
			"Before buying or booking for someone, an agent checks prices, shipping and returns. If it can’t read those pages, it holds back.",
		),
		fix: tl(
			"Publiez des pages de conditions, de livraison, de retours (ou de tarifs) en texte simple, liées depuis l’accueil.",
			"Publish terms, shipping, returns (or pricing) pages as plain text, linked from the homepage.",
		),
		finding: tl(
			`Lisibles : ${policies(d.readable)}. Introuvables : ${policies(d.missing)}.`,
			`Readable: ${policies(d.readable)}. Not found: ${policies(d.missing)}.`,
		),
	}),
	"forms-accessible": (d) => ({
		title: tl("Formulaires utilisables par un agent", "Forms an agent can fill"),
		why: tl(
			"Un agent remplit un formulaire en lisant les étiquettes des champs. Sans étiquette ni « autocomplete », il se trompe ou abandonne.",
			"An agent fills a form by reading field labels. Without labels or autocomplete, it guesses wrong or gives up.",
		),
		fix: tl(
			"Donnez à chaque champ une étiquette <label> et l’attribut autocomplete (email, tel, name, street-address…).",
			"Give every field a <label> and the autocomplete attribute (email, tel, name, street-address…).",
		),
		finding: d.fields
			? tl(
					`${d.labelled} % des champs étiquetés, ${d.autocomplete} % des champs personnels avec autocomplete.`,
					`${d.labelled}% of fields labelled, ${d.autocomplete}% of personal fields with autocomplete.`,
				)
			: tl("Aucun formulaire trouvé sur les pages lues.", "No form found on the pages read."),
	}),
	captcha: (d) => ({
		title: tl("Pas de CAPTCHA bloquant", "No blocking CAPTCHA"),
		why: tl(
			"Un CAPTCHA à résoudre ou une page « vérification en cours » arrête net un agent : la vente ou la réservation est perdue.",
			"A CAPTCHA to solve or a “checking your browser” page stops an agent dead: the sale or booking is lost.",
		),
		fix: tl(
			"Préférez une protection invisible (Turnstile) et autorisez les agents vérifiés (Web Bot Auth) dans votre CDN ou pare-feu.",
			"Prefer invisible protection (Turnstile) and allow verified agents (Web Bot Auth) in your CDN or firewall.",
		),
		finding:
			Array.isArray(d.kinds) && d.kinds.length > 0
				? tl(`Détecté : ${list(d.kinds)}.`, `Detected: ${list(d.kinds)}.`)
				: tl("Aucun CAPTCHA ni défi détecté.", "No CAPTCHA or challenge detected."),
	}),
	"agent-robots": (d) => ({
		title: tl("Agents IA autorisés", "AI agents allowed"),
		why: tl(
			"ChatGPT, Claude, Perplexity et Gemini visitent votre site à la demande d’un client. Votre robots.txt dit s’ils sont bienvenus.",
			"ChatGPT, Claude, Perplexity and Gemini visit your site when a customer asks. Your robots.txt says whether they’re welcome.",
		),
		fix: tl(
			"Retirez les Disallow visant ChatGPT-User, Claude-User, Perplexity-User ou Google-Agent sur vos pages d’offre.",
			"Remove Disallow rules aimed at ChatGPT-User, Claude-User, Perplexity-User or Google-Agent on your offer pages.",
		),
		finding:
			Array.isArray(d.blocked) && (d.blocked.length > 0 || (Array.isArray(d.blockedPaths) && d.blockedPaths.length > 0))
				? tl(
						`Bloqués : ${list(d.blocked)}. Pages fermées : ${list(d.blockedPaths)}.`,
						`Blocked: ${list(d.blocked)}. Closed pages: ${list(d.blockedPaths)}.`,
					)
				: tl("Aucun agent bloqué.", "No agent blocked."),
	}),
	"llms-txt": (d) => ({
		title: "llms.txt",
		why: tl(
			"Un résumé de votre site en Markdown, avec les liens importants, que les agents lisent en premier (format proposé, pas encore un standard).",
			"A Markdown summary of your site with its key links, which agents read first (a proposed format, not yet a standard).",
		),
		fix: tl(
			"Publiez /llms.txt : un titre « # Votre marque », une phrase de résumé, puis vos pages clés en liens Markdown.",
			"Publish /llms.txt: a “# Your brand” title, a one-line summary, then your key pages as Markdown links.",
		),
		finding: llmsFinding(d),
	}),
	"agent-endpoints": (d) => ({
		title: tl("Points d’accès pour agents annoncés", "Agent endpoints announced"),
		why: tl(
			"Un serveur MCP ou un point NLWeb donne aux agents vos informations vérifiées sans deviner. Encore faut-il qu’ils le trouvent.",
			"An MCP server or NLWeb endpoint gives agents your verified information without guessing. They still need to find it.",
		),
		fix: tl(
			"Activez votre Brand MCP puis publiez le fichier /.well-known/ai-catalog.json et la ligne llms.txt fournis dans l’onglet « Brand MCP ».",
			"Turn on your Brand MCP, then publish the /.well-known/ai-catalog.json file and llms.txt line from the Brand MCP tab.",
		),
		finding: endpointFinding(d),
	}),
	"web-bot-auth": (d) => ({
		title: tl("Agents vérifiés (Web Bot Auth)", "Verified agents (Web Bot Auth)"),
		why: tl(
			"Les agents de ChatGPT et de Google signent leurs requêtes (Web Bot Auth). Votre CDN peut ainsi les laisser passer sans CAPTCHA.",
			"ChatGPT’s and Google’s agents sign their requests (Web Bot Auth), so your CDN can let them through without a CAPTCHA.",
		),
		fix: tl(
			"Dans votre CDN ou anti-bot, autorisez les agents signés vérifiés (par exemple « Verified Bots / Signed Agents » chez Cloudflare).",
			"In your CDN or bot manager, allow verified signed agents (for example Cloudflare’s “Verified Bots / Signed Agents”).",
		),
		finding:
			Array.isArray(d.protection) && d.protection.length > 0
				? tl(`Protection détectée : ${list(d.protection)}.`, `Protection detected: ${list(d.protection)}.`)
				: tl(
						"Aucune protection anti-robots détectée devant le site.",
						"No bot protection detected in front of the site.",
					),
	}),
	"ucp-profile": (d) => ({
		title: tl("Profil Universal Commerce Protocol", "Universal Commerce Protocol profile"),
		why: tl(
			"Google (AI Mode, Gemini) découvre le paiement intégré d’une boutique par le fichier /.well-known/ucp.",
			"Google (AI Mode, Gemini) discovers a shop’s built-in checkout through the /.well-known/ucp file.",
		),
		fix: tl(
			"Si votre plateforme le propose (Shopify, intégrations Google Merchant), activez UCP ; sinon, gardez un flux Merchant Center à jour.",
			"If your platform offers it (Shopify, Google Merchant integrations), turn on UCP; otherwise keep a Merchant Center feed current.",
		),
		finding: d.found
			? tl(`Présent (version ${d.version || "?"}).`, `Present (version ${d.version || "?"}).`)
			: tl("Absent.", "Missing."),
	}),
};

export function readinessCopy(check: ReadinessCheck): ReadinessCopy {
	return READINESS_COPY[check.id](check.details);
}

const STEP_TITLES: Record<JourneyStepId, () => string> = {
	find: () => tl("Trouver l’offre", "Find the offer"),
	read: () => tl("Lire la page sans JavaScript", "Read the page without JavaScript"),
	price: () => tl("Lire le prix", "Read the price"),
	action: () => tl("Repérer le bouton d’achat ou de réservation", "Spot the buy or book control"),
	conditions: () => tl("Vérifier les conditions", "Check the terms"),
	"next-step": () => tl("Ouvrir l’étape suivante", "Open the next step"),
};

const FIND_VIA: Record<string, () => string> = {
	catalog: () => tl("trouvée dans votre flux produits", "found in your product feed"),
	"site-search": () => tl("trouvée par la recherche du site", "found through the site search"),
	"home-links": () => tl("trouvée dans les liens de l’accueil", "found in the homepage links"),
};

const ACTION_KINDS: Record<string, () => string> = {
	form: () => tl("un vrai formulaire, utilisable sans JavaScript", "a real form, usable without JavaScript"),
	link: () => tl("un lien", "a link"),
	button: () => tl("un bouton qui dépend de JavaScript", "a button that depends on JavaScript"),
};

function stepFinding(item: JourneyStep): string {
	const d = item.details;
	const findings: Record<JourneyStepId, () => string> = {
		find: () =>
			item.status === "pass"
				? (FIND_VIA[String(d.via)]?.() ?? "")
				: tl("Aucune page ne correspond à la recherche.", "No page matches the search."),
		read: () =>
			tl(`${d.words ?? 0} mots lisibles sans JavaScript.`, `${d.words ?? 0} words readable without JavaScript.`),
		price: () =>
			item.status === "fail"
				? tl("Aucun prix lisible.", "No readable price.")
				: tl(
						`${d.price} ${d.currency ?? ""} (${d.source === "json-ld" ? "données structurées" : "texte de la page"}).`,
						`${d.price} ${d.currency ?? ""} (${d.source === "json-ld" ? "structured data" : "page text"}).`,
					),
		action: () =>
			item.status === "fail"
				? tl("Aucun bouton d’achat ou de réservation repéré.", "No buy or book control found.")
				: tl(
						`« ${d.label} » : ${ACTION_KINDS[String(d.kind)]?.() ?? ""}.`,
						`“${d.label}”: ${ACTION_KINDS[String(d.kind)]?.() ?? ""}.`,
					),
		conditions: () =>
			tl(
				`${Array.isArray(d.readable) ? d.readable.length : 0} page(s) de conditions lisibles sur ${Array.isArray(d.linked) ? d.linked.length : 0} liée(s).`,
				`${Array.isArray(d.readable) ? d.readable.length : 0} readable terms page(s) out of ${Array.isArray(d.linked) ? d.linked.length : 0} linked.`,
			),
		"next-step": () =>
			item.status === "skip"
				? tl(
						"Non testé : l’étape suivante demande d’envoyer un formulaire.",
						"Not tested: the next step needs a form submission.",
					)
				: tl(`Réponse HTTP ${d.status}.`, `HTTP ${d.status}.`),
	};
	return findings[item.id]();
}

export function journeyCopy(item: JourneyStep): { title: string; finding: string } {
	return { title: STEP_TITLES[item.id](), finding: stepFinding(item) };
}

const ISSUE_MESSAGES: Record<IssueCode, (field: string) => string> = {
	missing: (field) => tl(`Champ obligatoire « ${field} » manquant.`, `Required field “${field}” is missing.`),
	"invalid-url": (field) =>
		tl(
			`« ${field} » doit être une adresse web complète (https://…).`,
			`“${field}” must be a full web address (https://…).`,
		),
	"invalid-availability": () =>
		tl(
			"Disponibilité inconnue : utilisez in_stock, out_of_stock, pre_order, backorder ou unknown.",
			"Unknown availability: use in_stock, out_of_stock, pre_order, backorder or unknown.",
		),
	"invalid-price": () =>
		tl(
			"Prix invalide : il faut un montant positif et un code devise, par exemple « 15000 XOF ».",
			"Invalid price: use a positive amount and a currency code, e.g. “79.99 USD”.",
		),
	"invalid-country": (field) =>
		tl(
			`« ${field} » attend des codes pays à deux lettres (SN, FR…).`,
			`“${field}” expects two-letter country codes (US, FR…).`,
		),
	"invalid-gtin": () =>
		tl(
			"Le GTIN (code-barres) est invalide ; il sera retiré du flux.",
			"The GTIN (barcode) is invalid; it will be left out of the feed.",
		),
	"invalid-sale-price": () =>
		tl(
			"Le prix promotionnel doit être inférieur au prix, dans la même devise ; il est ignoré.",
			"The sale price must be lower than the price, in the same currency; it is ignored.",
		),
	"invalid-shipping-price": () =>
		tl(
			"Frais de livraison invalides ou dans une autre devise ; ils sont ignorés.",
			"Shipping price invalid or in another currency; it is ignored.",
		),
	"invalid-condition": () =>
		tl("État invalide : new, refurbished ou used.", "Invalid condition: new, refurbished or used."),
	"invalid-return-days": () =>
		tl(
			"Délai de retour invalide ou retours non acceptés ; il est ignoré.",
			"Return window invalid or returns not accepted; it is ignored.",
		),
	"title-too-long": () =>
		tl("Titre de plus de 150 caractères : il sera raccourci.", "Title over 150 characters: it will be shortened."),
	"description-too-long": () =>
		tl(
			"Description de plus de 5 000 caractères : elle sera raccourcie.",
			"Description over 5,000 characters: it will be shortened.",
		),
	"no-identifier": () =>
		tl(
			"Ni GTIN ni référence fabricant (MPN) : le produit sera plus difficile à rapprocher.",
			"No GTIN or manufacturer part number (MPN): the product is harder to match.",
		),
	"no-returns": () =>
		tl(
			"Politique de retour non précisée : renseignez-la dans les réglages du flux.",
			"Return policy not stated: set it in the feed settings.",
		),
	"no-shipping": () =>
		tl(
			"Frais de livraison inconnus : renseignez-les dans les réglages du flux.",
			"Shipping cost unknown: set it in the feed settings.",
		),
	"duplicate-id": () =>
		tl("Identifiant déjà utilisé par un autre produit.", "Identifier already used by another product."),
};

export function issueMessage(issue: FeedIssue): string {
	return ISSUE_MESSAGES[issue.code](issue.field);
}
