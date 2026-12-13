/**
 * Whose product a recommendation is: the tracked brand's, a competitor's, or
 * someone else's, from the maker the provider names, then the product's name,
 * then the address it links to. Who sells it (the merchant) is a separate fact.
 */

import { createHash } from "node:crypto";
import { type MentionConfig, normalizeDomain, wholeWordPattern } from "../mentions";
import type { AttributedProduct, ExtractedProduct, ProductOwner } from "./types";

/** Bump to re-derive every stored recommendation with a new extractor. */
export const SHOPPING_VERSION = 1;

const MIN_TERM_LENGTH = 2;
const STAMP_LENGTH = 16;

interface Subject {
	owner: ProductOwner;
	name: string;
	terms: string[];
	domains: string[];
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "");

function subjects(config: MentionConfig): Subject[] {
	const toSubject = (owner: ProductOwner, subject: MentionConfig["brand"]): Subject => ({
		owner,
		name: subject.name,
		terms: [subject.name, ...subject.aliases]
			.map((term) => fold(term.trim()))
			.filter((term) => term.length >= MIN_TERM_LENGTH),
		domains: subject.domains.map(normalizeDomain).filter(Boolean),
	});
	return [
		toSubject("brand", config.brand),
		...config.competitors.map((competitor) => toSubject("competitor", competitor)),
	];
}

/** Where a subject's name or alias first appears in a text, or -1. */
function firstIndex(subject: Subject, text: string): number {
	const folded = fold(text);
	const found = subject.terms.map((term) => folded.search(wholeWordPattern(term))).filter((index) => index >= 0);
	return found.length > 0 ? Math.min(...found) : -1;
}

/** The subject named first in a text: "Coque Spigen pour iPhone" belongs to Spigen, not Apple. */
function namedFirst(all: Subject[], text: string | null): Subject | null {
	if (!text) return null;
	const hits = all.map((subject) => ({ subject, index: firstIndex(subject, text) })).filter((hit) => hit.index >= 0);
	hits.sort((a, b) => a.index - b.index);
	return hits[0]?.subject ?? null;
}

function hostOf(url: string | null): string | null {
	if (!url) return null;
	try {
		return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
	} catch {
		return null;
	}
}

function byDomain(all: Subject[], url: string | null): Subject | null {
	const host = hostOf(url);
	if (!host) return null;
	return (
		all.find((subject) => subject.domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) ?? null
	);
}

export function attributeProduct(product: ExtractedProduct, config: MentionConfig): AttributedProduct {
	const all = subjects(config);
	const subject = namedFirst(all, product.productBrand) ?? namedFirst(all, product.name) ?? byDomain(all, product.url);
	return {
		...product,
		owner: subject?.owner ?? "other",
		competitorName: subject?.owner === "competitor" ? subject.name : null,
	};
}

/** Which tracked company a merchant is, if any (a brand selling through its own shop). */
export function merchantOwner(merchant: string, config: MentionConfig): { owner: ProductOwner; name: string | null } {
	const subject = namedFirst(subjects(config), merchant);
	return { owner: subject?.owner ?? "other", name: subject?.name ?? null };
}

/** Changes when the extractor or the brand and competitors it attributes to change. */
export function shoppingStamp(config: MentionConfig): string {
	const digest = createHash("sha256")
		.update(
			JSON.stringify({
				brand: config.brand,
				competitors: [...config.competitors].sort((a, b) => a.name.localeCompare(b.name)),
			}),
		)
		.digest("hex")
		.slice(0, STAMP_LENGTH);
	return `${SHOPPING_VERSION}:${digest}`;
}
