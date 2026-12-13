/** The kinds of facts a brand can vouch for, and the knobs that bound the checking. */

export const VERIFY_FACTS_QUEUE = "verify-facts";

export const FACT_CATEGORIES = [
	"legal-name",
	"founded",
	"headquarters",
	"address",
	"phone",
	"website",
	"executive",
	"product",
	"price",
	"service-area",
	"hours",
	"key-figure",
	"certification",
	"custom",
] as const;
export type FactCategory = (typeof FACT_CATEGORIES)[number];

export const FACT_IMPORTANCES = ["high", "medium", "low"] as const;
export type FactImportance = (typeof FACT_IMPORTANCES)[number];

export const ERROR_STATUSES = ["new", "fixing", "fixed", "ignored", "false_positive"] as const;
export type ErrorStatus = (typeof ERROR_STATUSES)[number];

/** Still worth acting on: shown in the open list, the digest, the API and the GEO plan. */
export const OPEN_ERROR_STATUSES = ["new", "fixing"] as const satisfies readonly ErrorStatus[];

/**
 * At most this many answers are checked per brand per UTC day, one LLM call each. A brand
 * tracking 50 prompts on 4 models daily stays under it; past it, answers go unchecked that day.
 */
export const DAILY_CHECK_LIMIT = 250;

/**
 * An open error is marked fixed after this many collection days (UTC) on which answers from
 * the models that made it were checked and none repeated it.
 */
export const FIXED_AFTER_CLEAN_DAYS = 3;

/** Only answers this recent are checked: a replay of old history never spends on it. */
export const RECENT_RUN_DAYS = 3;

/** Answer text beyond this is not sent to the checker. */
export const MAX_ANSWER_CHARS = 12_000;

export const MAX_FACTS = 80;

export function isFactCategory(value: unknown): value is FactCategory {
	return typeof value === "string" && (FACT_CATEGORIES as readonly string[]).includes(value);
}

export function isFactImportance(value: unknown): value is FactImportance {
	return typeof value === "string" && (FACT_IMPORTANCES as readonly string[]).includes(value);
}

export function isErrorStatus(value: unknown): value is ErrorStatus {
	return typeof value === "string" && (ERROR_STATUSES as readonly string[]).includes(value);
}

/** English names, for the checker's prompt; the interface has its own wording. */
export const CATEGORY_NAMES: Record<FactCategory, string> = {
	"legal-name": "legal name",
	founded: "founding date",
	headquarters: "headquarters",
	address: "address",
	phone: "phone number",
	website: "website",
	executive: "executive",
	product: "flagship product or service",
	price: "public price",
	"service-area": "area served",
	hours: "opening hours",
	"key-figure": "key figure",
	certification: "certification or accreditation",
	custom: "fact",
};

/** Higher for graver: the reverse of FACT_IMPORTANCES' order. */
export function importanceRank(importance: string): number {
	const index = (FACT_IMPORTANCES as readonly string[]).indexOf(importance);
	return index < 0 ? 0 : FACT_IMPORTANCES.length - index;
}
