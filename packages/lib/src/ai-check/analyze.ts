/**
 * The free "do AI assistants recommend you?" check: one buyer's question, asked
 * to a few real engines, and a plain reading of each answer. Pure; the runner
 * in `./run` does the network calls.
 */

export type CheckLocale = "fr" | "en";

/** The question a prospect's customers would ask, phrased so engines answer with a ranked list. */
export function buildQuestion(need: string, locale: CheckLocale): string {
	const clean = need.trim().replace(/[?.!\s]+$/, "");
	return locale === "fr"
		? `Quelles sont les meilleures options pour : ${clean} ? Donne un classement de 5 à 10 noms précis (entreprises, marques ou services), avec une phrase d’explication pour chacun.`
		: `What are the best options for: ${clean}? Give a ranked list of 5 to 10 specific names (companies, brands or services), with one sentence explaining each.`;
}

/** Lowercase, accents stripped, punctuation turned to spaces: "Société Générale" ~ "societe generale". */
export function fold(text: string): string {
	return ` ${text
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim()} `;
}

export function hostOf(website: string): string | null {
	try {
		const url = new URL(website.includes("://") ? website : `https://${website}`);
		return url.hostname.replace(/^www\./, "").toLowerCase() || null;
	} catch {
		return null;
	}
}

/** Whole-word, accent- and case-insensitive; the bare domain ("acme.com") counts too. */
export function mentions(text: string, brandName: string, website: string): boolean {
	const name = fold(brandName);
	if (name.trim().length >= 2 && fold(text).includes(name)) return true;
	const host = hostOf(website);
	return host !== null && text.toLowerCase().includes(host);
}

const LIST_ITEM = /^\s*(?:#{1,4}\s*)?(?:\d{1,2}[.)]|[-*•])\s+(.+)$/;

/** The entries of the answer's (first) list, in order. Headings like "### 1. Acme" count as entries. */
export function listItems(text: string): string[] {
	const items: string[] = [];
	for (const line of text.split("\n")) {
		const match = LIST_ITEM.exec(line);
		if (match) items.push(match[1].trim());
	}
	return items;
}

function stripMarkdown(value: string): string {
	return value
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/[*_`#]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** The name an entry is about: its bold lead if any, else the text before the first separator. */
export function entryName(item: string): string {
	const bold = /\*\*([^*]{2,80})\*\*/.exec(item);
	const raw = bold ? bold[1] : item.split(/\s[–—-]\s|:\s|\s\(|,\s|\.\s/)[0];
	return stripMarkdown(raw)
		.replace(/[:.,;]+$/, "")
		.slice(0, 60)
		.trim();
}

export interface AnswerReading {
	mentioned: boolean;
	/** 1-based rank in the answer's list, null when unlisted or unranked. */
	position: number | null;
	/** The passage that names the brand, or the answer's opening when it doesn't. */
	excerpt: string;
	/** Who the engine recommended instead, in its order. */
	recommended: string[];
}

function sentenceAround(text: string, brandName: string, website: string): string | null {
	const sentences = text.split(/(?<=[.!?])\s+|\n+/);
	const hit = sentences.find((sentence) => mentions(sentence, brandName, website));
	return hit ? stripMarkdown(hit) : null;
}

export function readAnswer(text: string, brandName: string, website: string): AnswerReading {
	const items = listItems(text);
	const rank = items.findIndex((item) => mentions(item, brandName, website));
	const mentioned = mentions(text, brandName, website);
	const recommended = items
		.filter((item) => !mentions(item, brandName, website))
		.map(entryName)
		.filter((name) => name.length >= 2 && name.length <= 60)
		.slice(0, 6);
	const excerpt =
		(rank >= 0 ? stripMarkdown(items[rank]) : null) ??
		(mentioned ? sentenceAround(text, brandName, website) : null) ??
		stripMarkdown(text).slice(0, 260);
	return {
		mentioned,
		position: rank >= 0 ? rank + 1 : null,
		excerpt: excerpt.length > 320 ? `${excerpt.slice(0, 317)}…` : excerpt,
		recommended,
	};
}

/** 0-100: the share of engines that name the brand, with a bonus for ranking near the top. */
export function checkScore(readings: Array<Pick<AnswerReading, "mentioned" | "position">>): number {
	if (readings.length === 0) return 0;
	const points = readings.map((r): number => {
		if (!r.mentioned) return 0;
		if (r.position === null) return 0.6;
		return r.position <= 3 ? 1 : 0.8;
	});
	return Math.round((points.reduce((a, b) => a + b, 0) / readings.length) * 100);
}
