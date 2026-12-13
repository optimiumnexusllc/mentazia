/**
 * What a question is for, from its words alone (French and English): its prompt
 * type, its stage in the buying journey and its search intent. Deterministic,
 * so the same question is always filed the same way.
 */

import { words } from "../content/keywords";
import type { DemandIntent, JourneyStage } from "../db/schema-demand";

export type PromptType =
	| "recommendation"
	| "comparison"
	| "price"
	| "review"
	| "purchase"
	| "local"
	| "how-to"
	| "definition"
	| "support"
	| "other";

export const PROMPT_TYPES: readonly PromptType[] = [
	"support",
	"comparison",
	"price",
	"purchase",
	"review",
	"local",
	"recommendation",
	"definition",
	"how-to",
	"other",
];

/**
 * Accents dropped, so "comparé" and "compare" are one word. The pattern matches any
 * combining mark once decomposed: the accent of "é" ("e" + U+0301), never "e" itself.
 */
function bare(text: string): string {
	return text.normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

/**
 * Word starts (stems), whole words and phrases per type, on text without accents, checked in
 * the order of PROMPT_TYPES: a support question that mentions a price is still a support question.
 */
interface Cue {
	stems: string[];
	exact: string[];
	phrases: string[];
}

const CUES: Record<Exclude<PromptType, "other">, Cue> = {
	support: {
		stems: ["resili", "annul", "rembours", "reclam", "erreur", "bloque", "cancel", "refund", "unsubscri"],
		exact: ["bug", "panne", "pannes", "contacter", "contact"],
		phrases: [
			"mot de passe",
			"service client",
			"ne marche pas",
			"ne fonctionne pas",
			"se connecter",
			"not working",
			"log in",
			"reset password",
			"customer service",
		],
	},
	comparison: {
		stems: ["compar", "alternativ", "differen", "concurren"],
		exact: ["vs", "versus"],
		phrases: ["mieux que", "better than", "instead of", "plutot que"],
	},
	price: {
		stems: ["tarif", "combien", "pricing", "devis", "fcfa"],
		exact: [
			"prix",
			"cout",
			"couts",
			"coute",
			"coutent",
			"cher",
			"chere",
			"chers",
			"price",
			"prices",
			"cost",
			"costs",
			"euro",
			"euros",
		],
		phrases: ["how much"],
	},
	purchase: {
		stems: ["achet", "abonn", "inscri", "promo", "reduc", "souscri", "coupon", "discount"],
		exact: ["acheter", "commander", "buy", "order"],
		phrases: ["sign up", "ouvrir un compte", "open an account"],
	},
	review: {
		stems: ["fiabl", "arnaque", "serieu", "review", "legit", "scam", "temoign", "trustworth"],
		exact: ["avis"],
		phrases: ["retour d experience", "est-ce que ca vaut"],
	},
	local: {
		stems: ["livraison", "nearby", "deliver"],
		exact: ["near", "ouvert", "ouverte", "adresse"],
		phrases: ["pres de", "proche de", "a cote de", "autour de", "pres de chez moi"],
	},
	recommendation: {
		stems: ["meilleur", "recommand", "conseil", "suggest", "choisir"],
		exact: ["top", "best", "quel", "quelle", "quels", "quelles", "which", "choose"],
		phrases: [],
	},
	definition: {
		stems: ["definition", "signifi"],
		exact: ["definir"],
		phrases: ["qu est-ce", "qu est ce", "c est quoi", "what is", "what are", "what does"],
	},
	"how-to": {
		stems: ["etape", "tuto", "astuce", "methode"],
		exact: ["comment", "how", "guide", "steps"],
		phrases: [],
	},
};

const STAGE_OF: Record<PromptType, JourneyStage> = {
	support: "post-purchase",
	comparison: "comparison",
	recommendation: "comparison",
	price: "decision",
	purchase: "decision",
	review: "decision",
	local: "decision",
	definition: "discovery",
	"how-to": "discovery",
	other: "discovery",
};

const INTENT_OF: Record<PromptType, DemandIntent> = {
	support: "support",
	purchase: "transactional",
	price: "transactional",
	local: "transactional",
	comparison: "commercial",
	recommendation: "commercial",
	review: "commercial",
	definition: "informational",
	"how-to": "informational",
	other: "informational",
};

/** Up to this many meaningful words, a query that is mostly a brand name is someone looking for the brand. */
const NAVIGATIONAL_MAX_WORDS = 3;

function matches(tokens: readonly string[], type: Exclude<PromptType, "other">): boolean {
	const cue = CUES[type];
	const padded = ` ${tokens.join(" ")} `;
	return (
		cue.exact.some((word) => tokens.includes(word)) ||
		cue.stems.some((stem) => tokens.some((token) => token.startsWith(stem))) ||
		cue.phrases.some((phrase) => padded.includes(` ${phrase} `))
	);
}

/** "A ou B ?" compares two options; "où" (where) loses its accent later, so it is told apart first. */
function offersChoice(text: string): boolean {
	return words(text.toLowerCase()).includes("ou");
}

export function promptTypeOf(text: string): PromptType {
	const tokens = words(bare(text.toLowerCase()));
	const found = PROMPT_TYPES.find(
		(type): type is Exclude<PromptType, "other"> => type !== "other" && matches(tokens, type),
	);
	if (found && found !== "recommendation" && found !== "definition" && found !== "how-to") return found;
	if (offersChoice(text)) return "comparison";
	return found ?? "other";
}

export interface Classification {
	type: PromptType;
	stage: JourneyStage;
	intent: DemandIntent;
}

/**
 * The brand's own name changes the reading: "how to use Acme" comes after the
 * purchase, and a query that is little more than a name is navigational.
 */
export function classify(text: string, brandTerms: readonly string[] = []): Classification {
	const type = promptTypeOf(text);
	const tokens = words(bare(text.toLowerCase()));
	const brandWords = new Set(brandTerms.flatMap((term) => words(bare(term.toLowerCase()))));
	const namesBrand = tokens.some((token) => brandWords.has(token));
	const others = tokens.filter((token) => !brandWords.has(token));
	if (namesBrand && type === "other" && others.length <= NAVIGATIONAL_MAX_WORDS) {
		return { type, stage: "decision", intent: "navigational" };
	}
	if (namesBrand && type === "how-to") return { type, stage: "post-purchase", intent: "support" };
	return { type, stage: STAGE_OF[type], intent: INTENT_OF[type] };
}
