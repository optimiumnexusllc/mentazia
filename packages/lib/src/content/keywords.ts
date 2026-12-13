/**
 * Turns a prompt ("Quelle est la meilleure banque en ligne au Sénégal ?") into the
 * few keywords people would type for it ("banque ligne sénégal"), and tells
 * near-identical questions apart from new ones. Deterministic, so a prompt is
 * only re-extracted when its text changes.
 */

const STOPWORDS = new Set(
	[
		// French
		"a à afin ai aie aient ainsi alors as au aucun aucune aupres auprès aussi autre autres aux avec avez avoir avons ayant",
		"bien c ça car ce ceci cela celle celles celui ces cet cette ceux chaque chez ci comme comment conseillez conseilles conseiller",
		"d dans de des dois doit donc dont du elle elles en encore entre es est et été etes êtes etre être eu eux faire fais fait faut",
		"il ils j je l la le les leur leurs lui m ma mais me même mes moi mon n ne ni nos notre nous o on ont ou où par parmi pas",
		"peut peuvent peux plus pour pourquoi pouvez pourriez puis puis-je qu quand que quel quelle quelles quels qui quoi recommandez",
		"recommander recommandes s sa sans se ses si sois soit son sont suis sur svp t ta te tes toi ton tous tout toute toutes très",
		"trouver tu un une vers voici voilà vos votre vous y connaissez donner dire indiquer citer liste lister existe existent",
		"faudrait faudra est-ce quelqu quelque quelques avez-vous pouvez-vous connais jusqu lorsqu puisqu",
		// English
		"about an and any are as at be can could do does for from get give have how i i'm in into is it its know list",
		"me my of on or please recommend should so suggest tell than that the their them there these they this to what when where",
		"which who whom why will with would you your",
	]
		.join(" ")
		.split(" "),
);

/** Words that qualify a search without changing its subject. */
const QUALIFIERS = new Set(
	"meilleur meilleure meilleurs meilleures top bon bonne bons bonnes fiable fiables recommandé recommandée recommandés pas cher chère moins best good top-rated cheap cheapest reliable affordable".split(
		" ",
	),
);

const QUESTION_WORDS = new Set(
	"qui que quoi quel quelle quels quelles comment où ou pourquoi quand combien est-ce peut-on faut-il how what which who where why when is are can should do does".split(
		" ",
	),
);

/** Limits shared by Google Ads and AI Keyword Data. */
const KEYWORD_MAX_WORDS = 10;
const KEYWORD_MAX_CHARS = 80;
/** A prompt's keyword keeps its first words: longer phrases have no measurable volume. */
const MAX_KEYWORD_WORDS = 6;
const HEAD_WORDS = 2;
const MAX_KEYWORDS = 3;
const MIN_KEYWORD_CHARS = 2;
const STEM_MIN_LENGTH = 4;

const isDigit = (char: string) => char >= "0" && char <= "9";
const isLetter = (char: string) => char.toLowerCase() !== char.toUpperCase();
const COMBINING_MARKS = { from: 0x0300, to: 0x036f };
const YEAR_DIGITS = 4;

/** Lowercase words, punctuation dropped; elided articles ("l'", "qu'") become stopwords. */
export function words(text: string): string[] {
	const spaced = [...text.toLowerCase()]
		.map((char) => (isLetter(char) || isDigit(char) || char === "-" ? char : " "))
		.join("");
	return spaced.split(" ").map(trimHyphens).filter(Boolean);
}

function trimHyphens(word: string): string {
	const chars = [...word];
	const start = chars.findIndex((char) => char !== "-");
	if (start === -1) return "";
	const end = chars.length - [...chars].reverse().findIndex((char) => char !== "-");
	return chars.slice(start, end).join("");
}

const isYear = (word: string) => word.length === YEAR_DIGITS && [...word].every(isDigit);

export function contentWords(text: string): string[] {
	return words(text).filter((word) => !STOPWORDS.has(word) && !isYear(word));
}

/** What both Google Ads and AI Keyword Data accept: at most 10 words and 80 characters, letters and digits only. */
export function keywordSafe(keyword: string): string {
	const limited = words(keyword).slice(0, KEYWORD_MAX_WORDS);
	return limited.reduce((kept, word) => {
		const next = kept ? `${kept} ${word}` : word;
		return next.length <= KEYWORD_MAX_CHARS ? next : kept;
	}, "");
}

/** One to three keywords for a prompt, most specific first. */
export function extractKeywords(prompt: string): string[] {
	const content = contentWords(prompt);
	if (content.length === 0) return [];
	const full = content.slice(0, MAX_KEYWORD_WORDS);
	const plain = full.filter((word) => !QUALIFIERS.has(word));
	const head = (plain.length > 0 ? plain : full).slice(0, HEAD_WORDS);
	const candidates = [full, plain, head]
		.map((list) => keywordSafe(list.join(" ")))
		.filter((keyword) => keyword.length >= MIN_KEYWORD_CHARS);
	return [...new Set(candidates)].slice(0, MAX_KEYWORDS);
}

/** Light stemming: accents and a plural "s" or "x" don't make a different question. */
function stem(word: string): string {
	const bare = [...word.normalize("NFD")]
		.filter((char) => {
			const code = char.codePointAt(0) ?? 0;
			return code < COMBINING_MARKS.from || code > COMBINING_MARKS.to;
		})
		.join("");
	const plural = bare.length >= STEM_MIN_LENGTH && (bare.endsWith("s") || bare.endsWith("x"));
	return plural ? bare.slice(0, -1) : bare;
}

export function signature(text: string): Set<string> {
	return new Set(
		contentWords(text)
			.filter((word) => !QUALIFIERS.has(word))
			.map(stem),
	);
}

export function similarity(a: Set<string>, b: Set<string>): number {
	if (a.size === 0 || b.size === 0) return 0;
	const shared = [...a].filter((word) => b.has(word)).length;
	return shared / (a.size + b.size - shared);
}

/** Two questions are the same when they share most of their meaningful words. */
export const DUPLICATE_THRESHOLD = 0.6;

export function isDuplicate(text: string, others: readonly Set<string>[]): boolean {
	const own = signature(text);
	if (own.size === 0) return true;
	return others.some((other) => similarity(own, other) >= DUPLICATE_THRESHOLD);
}

/** Keeps the first of each group of near-identical texts, and none that repeats `existing`. */
export function dedupe<T>(items: readonly T[], text: (item: T) => string, existing: readonly string[] = []): T[] {
	const seen = existing.map(signature);
	return items.filter((item) => {
		const value = text(item);
		if (isDuplicate(value, seen)) return false;
		seen.push(signature(value));
		return true;
	});
}

export function looksLikeQuestion(text: string): boolean {
	const trimmed = text.trim();
	const first = words(trimmed)[0] ?? "";
	return QUESTION_WORDS.has(first) || trimmed.endsWith("?");
}

function stripEnd(text: string): string {
	const chars = [...text];
	const kept = chars.length - [...chars].reverse().findIndex((char) => !"?.! ".includes(char));
	return kept > chars.length ? "" : chars.slice(0, kept).join("");
}

/** A question as a person would ask an assistant, without calling a model. */
export function questionFrom(query: string, language: string): string {
	const trimmed = stripEnd(words(query).length > 0 ? query.trim().split(" ").filter(Boolean).join(" ") : "");
	if (!trimmed) return "";
	const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
	const english = language === "en";
	// Only French and English have a template; elsewhere the search itself, as a question, reads naturally.
	if (language !== "fr" && !english) return `${capitalized}?`;
	if (looksLikeQuestion(trimmed)) return `${capitalized}${english ? "?" : " ?"}`;
	return english ? `What do you recommend for ${trimmed}?` : `Que recommandez-vous pour « ${trimmed} » ?`;
}
