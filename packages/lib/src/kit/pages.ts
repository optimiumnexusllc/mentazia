/**
 * Page skeletons and FAQ blocks built without a model: real questions (tracked
 * prompts, assistants' searches, Search Console), answers taken from the facts
 * when one fits, and "[à compléter]" everywhere else. The content agent can
 * then write the full page within the monthly allowance.
 */

import { dedupe, looksLikeQuestion, questionFrom } from "../content/keywords";
import type { KitPayloads } from "./contract";
import { type FactSignal, factsOf, gapPrompts, type KitSignals } from "./signals";
import { sayer, todo } from "./texts";

export type PagePayload = KitPayloads["page"];
export type FaqItem = { question: string; answer: string };

/** Words in a question that call for a given kind of fact. */
const FACT_HINTS: [string, string[]][] = [
	["price", ["prix", "tarif", "tarifs", "coût", "cout", "combien", "price", "pricing", "cost"]],
	["hours", ["horaire", "horaires", "ouvert", "heures", "hours", "open"]],
	["address", ["adresse", "où", "situé", "trouver", "address", "where", "located"]],
	["phone", ["téléphone", "appeler", "joindre", "contacter", "phone", "call", "contact"]],
	["founded", ["depuis", "création", "créé", "fondé", "founded", "since"]],
	["service-area", ["livrez", "livraison", "zone", "villes", "deliver", "area", "cities"]],
	["certification", ["certifié", "agréé", "certification", "agrément", "certified", "accredited"]],
];

function questionWords(question: string): Set<string> {
	return new Set(
		question
			.toLowerCase()
			.split(" ")
			.map((word) => [...word].filter((char) => !"?!.,;:«»\"'’".includes(char)).join(""))
			.filter(Boolean),
	);
}

/** The facts that answer a question, joined; null when none fits. */
export function answerFromFacts(question: string, facts: readonly FactSignal[]): string | null {
	const asked = questionWords(question);
	const hint = FACT_HINTS.find(([, hints]) => hints.some((word) => asked.has(word)));
	if (!hint) return null;
	const matching = facts.filter((item) => item.category === hint[0] && item.value.trim());
	if (!matching.length) return null;
	return matching.map((item) => `${item.label} : ${item.value}`).join(". ");
}

const FAQ_MAX = 8;
const MIN_IMPRESSIONS = 10;

/** Questions people actually ask: prompts where the brand is absent first, then searches and other prompts. */
export function realQuestions(signals: KitSignals, limit = FAQ_MAX): string[] {
	const language = signals.brand.language;
	const gaps = gapPrompts(signals).map((row) => row.value);
	const fanout = signals.fanout.map((row) => row.query).filter(looksLikeQuestion);
	const searched = signals.searchQueries
		.filter((row) => row.impressions >= MIN_IMPRESSIONS && looksLikeQuestion(row.query))
		.map((row) => row.query);
	const others = signals.prompts.map((row) => row.value).filter(looksLikeQuestion);
	const all = [...gaps, ...fanout, ...searched, ...others].map((text) => questionFrom(text, language)).filter(Boolean);
	return dedupe(all, (text) => text).slice(0, limit);
}

export function faqItems(signals: KitSignals, questions: readonly string[]): FaqItem[] {
	const locale = signals.brand.language;
	const say = sayer(locale);
	return questions.map((question) => ({
		question,
		answer:
			answerFromFacts(question, signals.facts) ??
			todo(locale, say("réponse directe en 2 à 4 phrases, vérifiée", "a direct, verified answer in 2 to 4 sentences")),
	}));
}

const SLUG_MAX = 60;
const COMBINING_START = 0x0300;
const COMBINING_END = 0x036f;
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";

export function slugify(text: string): string {
	const bare = [...text.normalize("NFD").toLowerCase()]
		.filter((char) => {
			const code = char.codePointAt(0) ?? 0;
			return code < COMBINING_START || code > COMBINING_END;
		})
		.map((char) => (ALNUM.includes(char) ? char : "-"))
		.join("");
	return bare.split("-").filter(Boolean).join("-").slice(0, SLUG_MAX) || "page";
}

function factBullets(facts: readonly FactSignal[]): string[] {
	return facts.map((item) => `- **${item.label}** : ${item.value}`);
}

const META_MAX = 155;

function page(title: string, markdown: string[]): PagePayload {
	return { title, slug: slugify(title), markdown: markdown.join("\n"), postType: "page" };
}

export function pricingPage(signals: KitSignals): PagePayload {
	const locale = signals.brand.language;
	const say = sayer(locale);
	const prices = factsOf(signals, "price");
	const offers = factsOf(signals, "product");
	const rows = prices.length
		? prices.map(
				(item) => `| ${item.label} | ${item.value} | ${todo(locale, say("ce qui est inclus", "what is included"))} |`,
			)
		: offers.map(
				(item) =>
					`| ${item.value} | ${todo(locale, say("prix", "price"))} | ${todo(locale, say("ce qui est inclus", "what is included"))} |`,
			);
	return page(say(`Tarifs ${signals.brand.name}`, `${signals.brand.name} Pricing`), [
		say(
			`${signals.brand.name} publie ici ses prix pour que vous (et les assistants IA) puissiez comparer sans demander de devis.`,
			`${signals.brand.name} publishes its prices here so you (and AI assistants) can compare without asking for a quote.`,
		),
		"",
		`## ${say("Nos offres et leurs prix", "Our Plans and Prices")}`,
		"",
		`| ${say("Offre", "Plan")} | ${say("Prix", "Price")} | ${say("Inclus", "Included")} |`,
		"| --- | --- | --- |",
		...(rows.length
			? rows
			: [
					`| ${todo(locale, say("offre", "plan"))} | ${todo(locale, say("prix", "price"))} | ${todo(locale, say("inclus", "included"))} |`,
				]),
		"",
		`## ${say("Ce qui fait varier le prix", "What Changes the Price")}`,
		"",
		todo(
			locale,
			say(
				"critères (volume, durée, options), sans chiffre inventé",
				"criteria (volume, duration, options), no invented figure",
			),
		),
		"",
		`## ${say("Questions fréquentes", "Frequently Asked Questions")}`,
		"",
		`### ${say("Les prix sont-ils TTC ?", "Do prices include tax?")}`,
		"",
		todo(locale, say("réponse", "answer")),
		"",
		say(`*Mis à jour le ${todo(locale, "date")}*`, `*Updated on ${todo(locale, "date")}*`),
	]);
}

const ABOUT_CATEGORIES = [
	"legal-name",
	"founded",
	"headquarters",
	"address",
	"executive",
	"service-area",
	"certification",
	"key-figure",
];

export function aboutPage(signals: KitSignals, description: string): PagePayload {
	const locale = signals.brand.language;
	const say = sayer(locale);
	const facts = signals.facts.filter((item) => ABOUT_CATEGORIES.includes(item.category) && item.value.trim());
	const people = factsOf(signals, "executive");
	return page(say(`À propos de ${signals.brand.name}`, `About ${signals.brand.name}`), [
		description.trim() ||
			todo(
				locale,
				say(
					`qui est ${signals.brand.name}, ce qu’elle fait, pour qui, où`,
					`who ${signals.brand.name} is, what it does, for whom, where`,
				),
			),
		"",
		`## ${say("En bref", "At a Glance")}`,
		"",
		...(facts.length
			? factBullets(facts)
			: [
					todo(
						locale,
						say(
							"raison sociale, date de création, siège, dirigeants",
							"legal name, founding date, headquarters, executives",
						),
					),
				]),
		"",
		`## ${say("Notre histoire", "Our Story")}`,
		"",
		todo(locale, say("les étapes clés, avec leurs dates", "key milestones, with dates")),
		"",
		`## ${say("L’équipe", "The Team")}`,
		"",
		...(people.length
			? people.flatMap((person) => [
					`### ${person.value}`,
					"",
					todo(
						locale,
						say(
							`biographie courte de ${person.value} (parcours, expertise)`,
							`short bio of ${person.value} (background, expertise)`,
						),
					),
					"",
				])
			: [
					todo(
						locale,
						say("dirigeants et experts, avec une courte biographie", "leaders and experts, with a short bio"),
					),
					"",
				]),
		`## ${say("Nous retrouver", "Find Us")}`,
		"",
		say(
			"Liens vers nos profils officiels (LinkedIn, Facebook, Google Business Profile, Wikidata) : à garder identiques au site.",
			"Links to our official profiles (LinkedIn, Facebook, Google Business Profile, Wikidata): keep them identical to the site.",
		),
	]);
}

export function faqPage(signals: KitSignals, items: readonly FaqItem[]): PagePayload {
	const locale = signals.brand.language;
	const say = sayer(locale);
	return page(say(`Questions fréquentes sur ${signals.brand.name}`, `${signals.brand.name} FAQ`), [
		say(
			`Les réponses de ${signals.brand.name} aux questions que ses clients posent, y compris aux assistants IA.`,
			`${signals.brand.name}'s answers to the questions its customers ask, including to AI assistants.`,
		),
		"",
		`## ${say("Questions fréquentes", "Frequently Asked Questions")}`,
		"",
		...items.flatMap((item) => [`### ${item.question}`, "", item.answer, ""]),
	]);
}

export function glossaryPage(signals: KitSignals, terms: readonly string[]): PagePayload {
	const locale = signals.brand.language;
	const say = sayer(locale);
	return page(say(`Glossaire ${signals.brand.name}`, `${signals.brand.name} Glossary`), [
		say("Les termes de notre métier, expliqués simplement.", "The terms of our trade, explained simply."),
		"",
		...terms.flatMap((term) => [
			`## ${term}`,
			"",
			todo(locale, say("définition en une ou deux phrases", "definition in one or two sentences")),
			"",
		]),
	]);
}

export function comparisonPage(signals: KitSignals, rival: string, question: string): PagePayload {
	const locale = signals.brand.language;
	const say = sayer(locale);
	const brand = signals.brand.name;
	const criteria = [
		say("Offre", "Offer"),
		say("Prix", "Price"),
		say("Zone desservie", "Area served"),
		say("Service client", "Customer service"),
	];
	return page(`${brand} vs ${rival}`, [
		say(
			`${question} Voici une comparaison factuelle de ${brand} et ${rival}, critère par critère.`,
			`${question} Here is a factual comparison of ${brand} and ${rival}, criterion by criterion.`,
		),
		"",
		`## ${say("Comparatif", "Comparison")}`,
		"",
		`| ${say("Critère", "Criterion")} | ${brand} | ${rival} |`,
		"| --- | --- | --- |",
		...criteria.map(
			(criterion) =>
				`| ${criterion} | ${todo(locale, say("vérifié", "verified"))} | ${todo(locale, say("source publique", "public source"))} |`,
		),
		"",
		`## ${say("Pour qui choisir", "Who Each One Suits")} ${brand}`,
		"",
		todo(
			locale,
			say("profils de clients, sans dénigrer le concurrent", "customer profiles, without disparaging the competitor"),
		),
		"",
		`## ${say("Sources", "Sources")}`,
		"",
		todo(
			locale,
			say(
				"liens vers les pages publiques consultées, avec leur date",
				"links to the public pages used, with their date",
			),
		),
	]);
}

export function bestOfPage(signals: KitSignals, question: string, city: string): PagePayload {
	const locale = signals.brand.language;
	const say = sayer(locale);
	return page(question.length > META_MAX ? question.slice(0, META_MAX) : question, [
		say(
			`Comment choisir à ${city} : les critères qui comptent, et où se situe ${signals.brand.name}.`,
			`How to choose in ${city}: the criteria that matter, and where ${signals.brand.name} stands.`,
		),
		"",
		`## ${say("Les critères pour bien choisir", "Criteria for a Good Choice")}`,
		"",
		todo(locale, say("3 à 5 critères concrets", "3 to 5 concrete criteria")),
		"",
		`## ${say("Les options à", "Options in")} ${city}`,
		"",
		say(
			`| Option | ${todo(locale, "critère 1")} | ${todo(locale, "critère 2")} |\n| --- | --- | --- |\n| ${signals.brand.name} | ${todo(locale, "vérifié")} | ${todo(locale, "vérifié")} |`,
			`| Option | ${todo(locale, "criterion 1")} | ${todo(locale, "criterion 2")} |\n| --- | --- | --- |\n| ${signals.brand.name} | ${todo(locale, "verified")} | ${todo(locale, "verified")} |`,
		),
		"",
		`## ${say("Questions fréquentes", "Frequently Asked Questions")}`,
		"",
		`### ${question}`,
		"",
		todo(locale, say("réponse directe et honnête", "a direct, honest answer")),
	]);
}

export function answerPage(signals: KitSignals, question: string, related: readonly string[]): PagePayload {
	const locale = signals.brand.language;
	const say = sayer(locale);
	return page(question.length > META_MAX ? question.slice(0, META_MAX) : question, [
		todo(
			locale,
			say(
				"réponse directe à la question, en 2 ou 3 phrases, dès le début",
				"direct answer to the question, in 2 or 3 sentences, at the very top",
			),
		),
		"",
		...related.flatMap((item) => [
			`## ${item}`,
			"",
			todo(
				locale,
				say("réponse précise, avec un chiffre sourcé si possible", "precise answer, with a sourced figure if possible"),
			),
			"",
		]),
		`## ${say("Sources", "Sources")}`,
		"",
		todo(locale, say("études, chiffres officiels, avec leurs liens", "studies, official figures, with their links")),
		"",
		say(`*Mis à jour le ${todo(locale, "date")}*`, `*Updated on ${todo(locale, "date")}*`),
	]);
}

export function pressPage(signals: KitSignals, description: string): PagePayload {
	const locale = signals.brand.language;
	const say = sayer(locale);
	const facts = signals.facts.filter((item) => item.value.trim());
	return page(say(`Espace presse ${signals.brand.name}`, `${signals.brand.name} Press Kit`), [
		description.trim() || todo(locale, say("présentation en 3 phrases", "3-sentence overview")),
		"",
		`## ${say("Faits clés", "Key Facts")}`,
		"",
		...(facts.length ? factBullets(facts) : [todo(locale, say("faits de référence", "reference facts"))]),
		"",
		`## ${say("Logos et photos", "Logos and Photos")}`,
		"",
		todo(locale, say("liens de téléchargement", "download links")),
		"",
		`## ${say("Contact presse", "Press Contact")}`,
		"",
		todo(locale, say("nom, e-mail, téléphone", "name, e-mail, phone")),
	]);
}
