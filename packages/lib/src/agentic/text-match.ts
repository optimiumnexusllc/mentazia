/** Word-overlap matching shared by the agent journey and the Brand MCP search. */

const MIN_TOKEN_CHARS = 3;
// Letters with their accents removed: matches the "é" of "réserver" after NFD splits it.
const COMBINING_MARKS = /\p{M}/gu;
// Anything that is not a letter or digit: matches " " or "-", used to split a query into words.
const NON_WORD = /[^\p{L}\p{N}]+/u;

function normalize(value: string): string {
	return value.toLowerCase().normalize("NFD").replace(COMBINING_MARKS, "");
}

export function queryTokens(query: string): string[] {
	return normalize(query)
		.split(NON_WORD)
		.filter((token) => token.length >= MIN_TOKEN_CHARS);
}

/** Share of the query's words found in a text. */
export function matchScore(tokens: readonly string[], value: string): number {
	if (tokens.length === 0) return 0;
	const text = normalize(value);
	return tokens.filter((token) => text.includes(token)).length / tokens.length;
}
