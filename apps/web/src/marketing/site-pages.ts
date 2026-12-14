/**
 * The real pages of the public site, for the server features that draw
 * something per page (share images, Markdown, plain HTML delivery): the
 * sitemap's pages, plus published case studies, whose slugs live in the
 * database and are checked by their own route.
 */

import { normalizePath } from "@workspace/lib/edge";
import { allPages } from "./feeds";

let known: ReadonlySet<string> | null = null;

function knownPages(): ReadonlySet<string> {
	known ??= new Set(allPages().flatMap((page) => [page.fr, page.en]));
	return known;
}

// A case study's address: matches "/etudes-de-cas/acme-banque" and "/en/case-studies/acme-bank", not "/etudes-de-cas/a/b".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2F%28%3F%3Aetudes-de-cas%7Cen%5C%2Fcase-studies%29%5C%2F%5Ba-z0-9-%5D%7B3%2C90%7D%24&flags=&testString=%2Fetudes-de-cas%2Facme-banque%0A%2Fen%2Fcase-studies%2Facme-bank%0A%2Fetudes-de-cas%2Fa%2Fb
const CASE_STUDY = /^\/(?:etudes-de-cas|en\/case-studies)\/[a-z0-9-]{3,90}$/;

export function isCaseStudyPage(page: string): boolean {
	return CASE_STUDY.test(page);
}

/** Whether a normalized path is a page of the public site that exists (or, for a case study, may exist). */
export function isKnownSitePage(pathname: string): boolean {
	const page = normalizePath(pathname);
	return knownPages().has(page) || isCaseStudyPage(page);
}
