/**
 * What an agent that reads HTML without running JavaScript can find on a page: links by
 * purpose, forms and how well their fields are labelled, purchase or booking controls, and
 * CAPTCHA or bot-challenge markers.
 */

import { decodeEntities } from "../site-audit/html";
import type { FetchedPage } from "../site-audit/safe-fetch";

export interface PageLink {
	url: string;
	text: string;
}

// An anchor with its text: matches '<a href="/cgv">CGV</a>', captures the attributes and the inner HTML.
const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
// Any tag: matches "<span class=x>", removed to keep a link's words.
const TAG = /<[^>]+>/g;
// Whitespace runs: matches "\n  ", collapsed.
const SPACES = /\s+/g;
// A form element with its body: matches '<form action="/cart">…</form>'.
const FORM = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
// A field: matches '<input type="email" name="email">', '<select …>' or '<textarea …>'.
const FIELD = /<(input|select|textarea)\b([^>]*)>/gi;
// A label element: matches '<label for="email">E-mail</label>'.
const LABEL = /<label\b([^>]*)>([\s\S]*?)<\/label>/gi;
// Links that are not pages: matches "mailto:a@b.c" or "tel:+221", not "/contact".
const NON_PAGE_SCHEME = /^(mailto|tel|javascript):/i;
// Separators in a path: matches "/" or "-" in "/conditions-generales", read as spaces.
const PATH_SEPARATORS = /[/_-]+/g;
// A button: matches '<button type="submit">Acheter</button>'.
const BUTTON = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;

export function attr(tagAttributes: string, name: string): string | null {
	// One attribute in any quoting: for "href", matches 'href="/a"', "href='/a'" or "href=/a".
	const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
	const match = tagAttributes.match(pattern);
	if (!match) return null;
	return decodeEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

export function innerText(html: string): string {
	return decodeEntities(html.replace(TAG, " ")).replace(SPACES, " ").trim();
}

/** Same-site links with their visible text (or aria-label/title when the text is an icon). */
export function pageLinks(html: string, base: string): PageLink[] {
	const origin = new URL(base).origin;
	const seen = new Set<string>();
	return [...html.matchAll(ANCHOR)].flatMap((match) => {
		const attributes = match[1] ?? "";
		const href = attr(attributes, "href");
		if (!href || href.startsWith("#") || NON_PAGE_SCHEME.test(href)) return [];
		try {
			const url = new URL(href, base);
			url.hash = "";
			if (url.origin !== origin || seen.has(url.toString())) return [];
			seen.add(url.toString());
			const label = innerText(match[2] ?? "") || attr(attributes, "aria-label") || attr(attributes, "title") || "";
			return [{ url: url.toString(), text: label }];
		} catch {
			return [];
		}
	});
}

export type KeyPageKind = "terms" | "returns" | "shipping" | "pricing" | "contact" | "booking" | "privacy";

const KEY_PAGE_PATTERNS: Record<KeyPageKind, RegExp> = {
	// Matches "/cgv", "/conditions-generales" or "Terms of Service".
	terms: /(?<!\p{L})(cgv|cgu|conditions[\s_-]*g[ée]n[ée]rales|conditions[\s_-]*de[\s_-]*vente|terms|tos)(?!\p{L})/iu,
	// Matches "/retours" or "Refund policy".
	returns: /(?<!\p{L})(retours?|remboursements?|returns?|refunds?)(?!\p{L})/iu,
	// Matches "/livraison" or "Shipping".
	shipping: /(?<!\p{L})(livraisons?|exp[ée]ditions?|shipping|delivery)(?!\p{L})/iu,
	// Matches "/tarifs" or "Pricing".
	pricing: /(?<!\p{L})(tarifs?|prix|pricing|plans|price[s-]?list)(?!\p{L})/iu,
	// Matches "/contact" or "Nous contacter".
	contact: /(?<!\p{L})(contact(?:er|ez)?|nous[\s_-]*joindre)(?!\p{L})/iu,
	// Matches "/reservation" or "Book now".
	booking: /(?<!\p{L})(r[ée]serv\w*|booking|book|rendez[\s_-]*vous|rdv|appointments?)(?!\p{L})/iu,
	// Matches "/confidentialite" or "Privacy policy".
	privacy: /(?<!\p{L})(confidentialit[ée]|privacy|donn[ée]es[\s_-]*personnelles|rgpd|gdpr)(?!\p{L})/iu,
};

/** The first link of each purpose, read from the path and the visible text. */
export function keyPages(links: readonly PageLink[]): Partial<Record<KeyPageKind, string>> {
	const kinds = Object.keys(KEY_PAGE_PATTERNS) as KeyPageKind[];
	return Object.fromEntries(
		kinds.flatMap((kind) => {
			const pattern = KEY_PAGE_PATTERNS[kind];
			const found = links.find((link) => {
				const path = decodeURIComponent(new URL(link.url).pathname).replace(PATH_SEPARATORS, " ");
				return pattern.test(path) || pattern.test(link.text);
			});
			return found ? [[kind, found.url]] : [];
		}),
	);
}

/* Forms ------------------------------------------------------------------- */

const SKIPPED_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image"]);
// Personal data fields: matches name="email", name="billing_phone" or name="nom", which want autocomplete.
const PERSONAL_FIELD =
	/(e-?mail|phone|tel|first.?name|last.?name|full.?name|\bname\b|nom|pr[ée]nom|address|adresse|zip|postal|city|ville|country|pays)/i;

export interface FieldInfo {
	name: string;
	type: string;
	labelled: boolean;
	personal: boolean;
	autocomplete: boolean;
}

export interface FormInfo {
	action: string;
	method: string;
	fields: FieldInfo[];
	/** Text of its submit control, when it has one. */
	submit: string;
}

function labelledIds(html: string): Set<string> {
	return new Set(
		[...html.matchAll(LABEL)].map((match) => attr(match[1] ?? "", "for")).filter((id): id is string => Boolean(id)),
	);
}

function wrappedFields(html: string): Set<string> {
	return new Set(
		[...html.matchAll(LABEL)].flatMap((match) => [...(match[2] ?? "").matchAll(FIELD)].map((field) => field[0])),
	);
}

function fieldInfo(
	tagName: string,
	attributes: string,
	raw: string,
	ids: Set<string>,
	wrapped: Set<string>,
): FieldInfo | null {
	const type = (tagName.toLowerCase() === "input" ? attr(attributes, "type") : tagName)?.toLowerCase() ?? "text";
	if (SKIPPED_INPUT_TYPES.has(type)) return null;
	const id = attr(attributes, "id");
	const name = attr(attributes, "name") ?? id ?? "";
	const labelled =
		(id !== null && ids.has(id)) ||
		wrapped.has(raw) ||
		Boolean(attr(attributes, "aria-label")) ||
		Boolean(attr(attributes, "aria-labelledby")) ||
		Boolean(attr(attributes, "title"));
	const personal = type === "email" || type === "tel" || PERSONAL_FIELD.test(name);
	const autocomplete = Boolean(attr(attributes, "autocomplete")) && attr(attributes, "autocomplete") !== "off";
	return { name, type, labelled, personal, autocomplete };
}

function submitText(body: string, fieldsHtml: string): string {
	const button = [...body.matchAll(BUTTON)].find((match) => (attr(match[1] ?? "", "type") ?? "submit") === "submit");
	if (button) return innerText(button[2] ?? "") || attr(button[1] ?? "", "aria-label") || "";
	const input = [...fieldsHtml.matchAll(FIELD)].find((match) => attr(match[2] ?? "", "type") === "submit");
	return input ? (attr(input[2] ?? "", "value") ?? "") : "";
}

export function pageForms(html: string, base: string): FormInfo[] {
	const ids = labelledIds(html);
	const wrapped = wrappedFields(html);
	return [...html.matchAll(FORM)].map((match) => {
		const attributes = match[1] ?? "";
		const body = match[2] ?? "";
		const fields = [...body.matchAll(FIELD)]
			.map((field) => fieldInfo(field[1] ?? "input", field[2] ?? "", field[0], ids, wrapped))
			.filter((field): field is FieldInfo => field !== null);
		const action = attr(attributes, "action");
		let resolved = base;
		try {
			resolved = action ? new URL(action, base).toString() : base;
		} catch {
			resolved = base;
		}
		return {
			action: resolved,
			method: (attr(attributes, "method") ?? "get").toLowerCase(),
			fields,
			submit: submitText(body, body),
		};
	});
}

/* Purchase and booking controls ------------------------------------------- */

// Purchase or booking wording: matches "Ajouter au panier", "Add to cart", "Réserver" or "Book now".
export const ACTION_WORDS =
	/(ajouter au panier|add to (cart|bag|basket)|acheter|buy( it)? now|commander|order now|r[ée]server|book( now)?|prendre rendez[\s-]*vous|schedule|checkout|passer (la )?commande)/i;
// Cart, checkout or booking URLs: matches "/cart/add", "?add-to-cart=12" or "/reservation".
export const ACTION_URL = /(cart|panier|checkout|commande|add-to-cart|basket|book|reserv|rendez-vous|appointment)/i;

export interface ActionControl {
	/** A real form, which submits without JavaScript. */
	kind: "form" | "link" | "button";
	label: string;
	target: string | null;
}

export function actionControls(html: string, base: string): ActionControl[] {
	const forms = pageForms(html, base)
		.filter((form) => ACTION_URL.test(form.action) || ACTION_WORDS.test(form.submit))
		.map((form) => ({ kind: "form" as const, label: form.submit, target: form.action }));
	const links = pageLinks(html, base)
		.filter((link) => ACTION_WORDS.test(link.text))
		.map((link) => ({ kind: "link" as const, label: link.text, target: link.url }));
	const buttons = [...html.matchAll(BUTTON)]
		.map((match) => innerText(match[2] ?? "") || attr(match[1] ?? "", "aria-label") || "")
		.filter((label) => ACTION_WORDS.test(label))
		.map((label) => ({ kind: "button" as const, label, target: null }));
	return [...forms, ...links, ...buttons];
}

/* CAPTCHA and bot challenges ---------------------------------------------- */

export type CaptchaKind = "recaptcha" | "hcaptcha" | "turnstile" | "friendly-captcha" | "challenge-page";

const CAPTCHA_MARKERS: Array<{ kind: Exclude<CaptchaKind, "challenge-page">; pattern: RegExp }> = [
	// Matches 'class="g-recaptcha"' or "google.com/recaptcha/api.js".
	{ kind: "recaptcha", pattern: /(g-recaptcha|google\.com\/recaptcha|recaptcha\/api\.js|recaptcha\.net)/i },
	// Matches 'class="h-captcha"' or "js.hcaptcha.com".
	{ kind: "hcaptcha", pattern: /(h-captcha|hcaptcha\.com)/i },
	// Matches 'class="cf-turnstile"' or "challenges.cloudflare.com/turnstile".
	{ kind: "turnstile", pattern: /(cf-turnstile|challenges\.cloudflare\.com\/turnstile)/i },
	// Matches 'class="frc-captcha"'.
	{ kind: "friendly-captcha", pattern: /(frc-captcha|friendlycaptcha)/i },
];

// Interstitial bot challenges: matches Cloudflare's "_cf_chl_opt", DataDome's "captcha-delivery.com" or HUMAN's "px-captcha".
const CHALLENGE_BODY =
	/(_cf_chl_opt|cf-browser-verification|<title>\s*just a moment|captcha-delivery\.com|px-captcha|pardon our interruption|incapsula incident)/i;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY = 429;
const HTTP_UNAVAILABLE = 503;
const CHALLENGE_STATUSES = new Set([HTTP_FORBIDDEN, HTTP_TOO_MANY, HTTP_UNAVAILABLE]);

export function captchaMarkers(page: FetchedPage): CaptchaKind[] {
	const challenge =
		page.headers.get("cf-mitigated") === "challenge" ||
		(CHALLENGE_STATUSES.has(page.status) && CHALLENGE_BODY.test(page.body));
	const widgets = CAPTCHA_MARKERS.filter((marker) => marker.pattern.test(page.body)).map((marker) => marker.kind);
	return challenge ? ["challenge-page", ...widgets] : widgets;
}

/** Turnstile and Friendly Captcha usually pass a verified agent without a puzzle; the others ask a person. */
export function isBlockingCaptcha(kind: CaptchaKind): boolean {
	return kind === "challenge-page" || kind === "recaptcha" || kind === "hcaptcha";
}
