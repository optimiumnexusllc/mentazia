/**
 * Products read from an answer's text when the provider gives no product data:
 * list items, table rows and short headings that name something with a price.
 * Cautious on purpose: a lone price is not a product list, so fewer than two
 * candidates yields nothing, and each product carries how sure the reading is.
 */

import { type ParsedPrice, parsePrice } from "./price";
import type { ExtractedProduct } from "./types";

const CONFIDENCE = { bold: 0.75, link: 0.7, table: 0.7, plain: 0.55, heading: 0.5 } as const;
const MIN_PRODUCTS = 2;
const MAX_PRODUCTS = 20;
const MAX_NAME_LENGTH = 90;
const MAX_NAME_WORDS = 12;
const HEADING_LOOKAHEAD = 3;

/** Labels that introduce a price rather than name a product. */
const GENERIC_LABELS =
	/^(prix|price|budget|total|co[uû]t|cost|tarif|from|à partir de|a partir de|starting at|entre|between|moins de|under|around|environ|about|approx|pour|for|option|exemple|example|note)\b/i;

interface Candidate {
	name: string;
	price: ParsedPrice;
	merchant: string | null;
	url: string | null;
	confidence: number;
}

function stripMarkdown(text: string): string {
	return text
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*_`~]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function cleanName(raw: string): string | null {
	const name = stripMarkdown(raw)
		.replace(/^\d{1,2}[.)]\s+/, "")
		.replace(/^[\s:–—|-]+|[\s:–—|,-]+$/g, "")
		.trim();
	if (name.length < 3 || name.length > MAX_NAME_LENGTH || !/\p{L}/u.test(name)) return null;
	if (name.split(" ").length > MAX_NAME_WORDS || GENERIC_LABELS.test(name) || parsePrice(name)) return null;
	return name;
}

function firstUrl(text: string): string | null {
	return text.match(/\]\((https?:\/\/[^\s)]+)\)/)?.[1] ?? null;
}

/** "… 349 € chez Fnac", "… 599 € sur Amazon", "… $99 at Best Buy": a capitalized name after the price. */
function merchantAfter(text: string, price: ParsedPrice): string | null {
	const after = stripMarkdown(text.slice(text.indexOf(price.text) + price.text.length));
	const match = after.match(
		/^[^.;]{0,30}?\b(?:chez|sur|at|on|from|via)\s+([A-Z0-9][\w&'’.-]*(?:\s[A-Z0-9][\w&'’.-]*){0,2})/u,
	);
	return match?.[1]?.replace(/[.,]+$/, "") ?? null;
}

function fromListItem(body: string): Candidate | null {
	const price = parsePrice(body);
	if (!price) return null;
	const bold = body.match(/^\s*\*\*(.+?)\*\*/)?.[1];
	const link = body.match(/^\s*\[([^\]]+)\]\(https?:\/\//)?.[1];
	const plain = body.split(/\s[–—-]\s|:\s|\s\(/)[0] ?? "";
	const readings: [string | undefined, number][] = [
		[bold, CONFIDENCE.bold],
		[link, CONFIDENCE.link],
		[plain.includes(price.text) ? undefined : plain, CONFIDENCE.plain],
	];
	const [rawName = "", confidence] = readings.find(([reading]) => reading) ?? [undefined, 0];
	const name = cleanName(rawName);
	if (!name) return null;
	return { name, price, merchant: merchantAfter(body, price), url: firstUrl(body), confidence };
}

function cells(row: string): string[] {
	return row
		.trim()
		.replace(/^\||\|$/g, "")
		.split("|")
		.map((cell) => cell.trim());
}

function columnOf(header: string[], pattern: RegExp): number {
	return header.findIndex((cell) => pattern.test(stripMarkdown(cell)));
}

function fromTable(rows: string[]): Candidate[] {
	const [headerRow, separator, ...data] = rows;
	if (!headerRow || !separator || !/^[\s|:-]+$/.test(separator)) return [];
	const header = cells(headerRow);
	const nameColumn = Math.max(0, columnOf(header, /produit|product|mod[eè]le|model|nom|name|article/i));
	const priceColumn = columnOf(header, /prix|price|tarif|co[uû]t|cost/i);
	const merchantColumn = columnOf(
		header,
		/marchand|merchant|store|boutique|magasin|vendeur|retailer|o[uù] acheter|where to buy/i,
	);
	return data.flatMap((row) => {
		const values = cells(row);
		const price = parsePrice(priceColumn >= 0 ? values[priceColumn] : values.join(" "));
		const name = cleanName(values[nameColumn] ?? "");
		if (!price || !name) return [];
		const merchant = merchantColumn >= 0 ? cleanName(values[merchantColumn] ?? "") : null;
		return [{ name, price, merchant, url: firstUrl(row), confidence: CONFIDENCE.table }];
	});
}

function fromHeading(title: string, following: string[]): Candidate | null {
	if (/[?:]$/.test(title.trim())) return null;
	const name = cleanName(title);
	const priceLine = following.find((line) => parsePrice(line));
	const price = priceLine ? parsePrice(priceLine) : null;
	if (!name || !price || !priceLine) return null;
	return {
		name,
		price,
		merchant: merchantAfter(priceLine, price),
		url: firstUrl(title),
		confidence: CONFIDENCE.heading,
	};
}

function tableAt(lines: string[], start: number): string[] {
	const rows: string[] = [];
	for (let index = start; index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index] ?? ""); index += 1) {
		rows.push(lines[index] ?? "");
	}
	return rows;
}

function candidatesIn(text: string): Candidate[] {
	const lines = text.split("\n");
	const found: Candidate[] = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index] ?? "";
		const table = tableAt(lines, index);
		if (table.length > 0) {
			found.push(...fromTable(table));
			index += table.length;
			continue;
		}
		const item = line.match(/^\s*(?:[-*•+]|\d{1,2}[.)])\s+(.*)$/)?.[1];
		const heading = line.match(/^\s*#{2,4}\s+(.*)$/)?.[1];
		const following = lines.slice(index + 1, index + 1 + HEADING_LOOKAHEAD).filter((next) => !/^\s*#/.test(next));
		const candidate = (item && fromListItem(item)) || (heading && fromHeading(heading, following)) || null;
		if (candidate) found.push(candidate);
		index += 1;
	}
	return found;
}

const nameKey = (name: string) => name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** The products an answer lists with prices, in order; empty unless it lists at least two. */
export function textProducts(text: string | null | undefined): ExtractedProduct[] {
	if (!text) return [];
	const seen = new Set<string>();
	const unique = candidatesIn(text).filter((candidate) => {
		const key = nameKey(candidate.name);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	if (unique.length < MIN_PRODUCTS) return [];
	return unique.slice(0, MAX_PRODUCTS).map((candidate, index) => ({
		name: candidate.name,
		productBrand: null,
		price: candidate.price.amount,
		currency: candidate.price.currency,
		priceText: candidate.price.text,
		merchant: candidate.merchant,
		url: candidate.url,
		rating: null,
		position: index + 1,
		source: "text" as const,
		confidence: candidate.confidence,
	}));
}
