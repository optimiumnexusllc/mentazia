/**
 * A simulated agent visit: "find X on this site and buy or book it", done with plain HTTP
 * GETs as an agent that cannot run JavaScript would. Nothing is submitted: the cart or
 * booking step is only fetched to see whether it opens without a person solving a challenge.
 */

import { PRICE_PATTERN } from "../shopping/price";
import { visibleWordCount } from "../site-audit/audit";
import { type FetchedPage, normalizeAuditUrl, safeFetch } from "../site-audit/safe-fetch";
import type { Fetcher } from "./feed-sources";
import {
	type ActionControl,
	actionControls,
	captchaMarkers,
	innerText,
	isBlockingCaptcha,
	keyPages,
	type PageLink,
	pageForms,
	pageLinks,
} from "./html-scan";
import { extractJsonLdProducts } from "./jsonld";
import { detectPlatform, type Platform } from "./readiness";
import { matchScore, queryTokens } from "./text-match";

export { matchScore, queryTokens } from "./text-match";

export type JourneyStepId = "find" | "read" | "price" | "action" | "conditions" | "next-step";
export type JourneyStatus = "pass" | "warn" | "fail" | "skip";

export interface JourneyStep {
	id: JourneyStepId;
	status: JourneyStatus;
	/** The URL the step looked at, when any. */
	url: string | null;
	details: Record<string, string | number | boolean | string[]>;
}

export interface JourneyReport {
	query: string;
	website: string;
	ranAt: string;
	score: number;
	steps: JourneyStep[];
}

export interface CatalogEntry {
	title: string;
	url: string;
}

export interface JourneyInput {
	website: string;
	query: string;
	/** The brand's feed, searched before the site itself. */
	catalog?: readonly CatalogEntry[];
	fetcher?: Fetcher;
}

const HTTP_OK = 200;
const HTTP_CLIENT_ERROR = 400;
const HALF = 0.5;
const READABLE_WORDS = 50;
const PERCENT = 100;
const STEP_POINTS: Record<JourneyStatus, number> = { pass: 1, warn: HALF, fail: 0, skip: 0 };
function bestMatch<T>(tokens: readonly string[], items: readonly T[], textOf: (item: T) => string): T | null {
	const scored = items
		.map((item) => ({ item, score: matchScore(tokens, textOf(item)) }))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.score - a.score);
	return scored[0]?.item ?? null;
}

const SEARCH_PATHS: Record<Platform, (query: string) => string> = {
	shopify: (query) => `/search?q=${encodeURIComponent(query)}&type=product`,
	woocommerce: (query) => `/?s=${encodeURIComponent(query)}&post_type=product`,
	other: (query) => `/?s=${encodeURIComponent(query)}`,
};

/** The site's own search form, else the platform's search address. */
function searchUrl(home: FetchedPage, query: string): URL {
	const form = pageForms(home.body, home.url).find(
		(candidate) =>
			candidate.method === "get" &&
			candidate.fields.some((field) => field.type === "search" || field.name === "q" || field.name === "s"),
	);
	const field = form?.fields.find(
		(candidate) => candidate.type === "search" || candidate.name === "q" || candidate.name === "s",
	);
	if (form && field?.name) {
		const url = new URL(form.action);
		url.searchParams.set(field.name, query);
		return url;
	}
	return new URL(SEARCH_PATHS[detectPlatform(home.body)](query), home.url);
}

function step(
	id: JourneyStepId,
	status: JourneyStatus,
	url: string | null,
	details: JourneyStep["details"] = {},
): JourneyStep {
	return { id, status, url, details };
}

interface Found {
	url: string;
	via: "catalog" | "site-search" | "home-links";
}

async function findProduct(input: JourneyInput, home: FetchedPage, fetcher: Fetcher): Promise<Found | null> {
	const tokens = queryTokens(input.query);
	const fromCatalog = bestMatch(tokens, input.catalog ?? [], (entry) => entry.title);
	if (fromCatalog) return { url: fromCatalog.url, via: "catalog" };
	const results = await fetcher(searchUrl(home, input.query)).catch(() => null);
	const resultLinks: PageLink[] = results?.status === HTTP_OK ? pageLinks(results.body, results.url) : [];
	const searched = bestMatch(tokens, resultLinks, (link) => `${link.text} ${new URL(link.url).pathname}`);
	if (searched) return { url: searched.url, via: "site-search" };
	const linked = bestMatch(
		tokens,
		pageLinks(home.body, home.url),
		(link) => `${link.text} ${new URL(link.url).pathname}`,
	);
	return linked ? { url: linked.url, via: "home-links" } : null;
}

function priceStep(page: FetchedPage): JourneyStep {
	const offer = extractJsonLdProducts(page.body, page.url).find((product) => product.offer?.price !== null)?.offer;
	if (offer?.price !== null && offer?.price !== undefined) {
		return step("price", "pass", page.url, { price: offer.price, currency: offer.currency ?? "", source: "json-ld" });
	}
	const match = innerText(page.body).match(PRICE_PATTERN);
	return match
		? step("price", "warn", page.url, { price: match[0].trim(), source: "text" })
		: step("price", "fail", page.url, {});
}

function actionStep(page: FetchedPage, controls: readonly ActionControl[]): JourneyStep {
	const form = controls.find((control) => control.kind === "form");
	const link = controls.find((control) => control.kind === "link");
	const chosen = form ?? link ?? controls[0];
	if (!chosen) return step("action", "fail", page.url, { controls: 0 });
	const status: JourneyStatus = chosen.kind === "button" ? "warn" : "pass";
	return step("action", status, page.url, { kind: chosen.kind, label: chosen.label, target: chosen.target ?? "" });
}

async function conditionsStep(page: FetchedPage, fetcher: Fetcher): Promise<JourneyStep> {
	const pages = keyPages(pageLinks(page.body, page.url));
	const wanted = [pages.terms, pages.returns, pages.shipping].filter((url): url is string => Boolean(url));
	if (wanted.length === 0) return step("conditions", "fail", page.url, { linked: [] });
	const fetched = await Promise.all(wanted.map((url) => fetcher(new URL(url)).catch(() => null)));
	const readable = fetched
		.filter((item): item is FetchedPage => item?.status === HTTP_OK && visibleWordCount(item.body) >= READABLE_WORDS)
		.map((item) => item.url);
	return step("conditions", readable.length === wanted.length ? "pass" : "warn", page.url, {
		linked: wanted,
		readable,
	});
}

async function nextStep(control: ActionControl | undefined, origin: string, fetcher: Fetcher): Promise<JourneyStep> {
	const target = control?.kind === "link" ? control.target : null;
	if (!target) return step("next-step", "skip", null, { reason: control ? "needs-submit" : "no-control" });
	const url = new URL(target, origin);
	if (url.origin !== origin) return step("next-step", "skip", url.toString(), { reason: "other-site" });
	const page = await fetcher(url).catch(() => null);
	if (!page) return step("next-step", "fail", url.toString(), { status: 0 });
	const kinds = captchaMarkers(page);
	const blocked = kinds.some(isBlockingCaptcha);
	const status: JourneyStatus = page.status >= HTTP_OK && page.status < HTTP_CLIENT_ERROR && !blocked ? "pass" : "fail";
	return step("next-step", status, page.url, { status: page.status, captcha: kinds });
}

export function journeyScore(steps: readonly JourneyStep[]): number {
	const counted = steps.filter((item) => item.status !== "skip");
	if (counted.length === 0) return 0;
	return Math.round((counted.reduce((sum, item) => sum + STEP_POINTS[item.status], 0) / counted.length) * PERCENT);
}

function report(input: JourneyInput, website: string, steps: JourneyStep[]): JourneyReport {
	return { query: input.query, website, ranAt: new Date().toISOString(), score: journeyScore(steps), steps };
}

export async function simulateAgentJourney(input: JourneyInput): Promise<JourneyReport> {
	const fetcher = input.fetcher ?? safeFetch;
	const start = normalizeAuditUrl(input.website);
	const home = await fetcher(start).catch(() => null);
	if (home?.status !== HTTP_OK) {
		return report(input, start.toString(), [step("find", "fail", start.toString(), { status: home?.status ?? 0 })]);
	}
	const found = await findProduct(input, home, fetcher);
	if (!found) return report(input, home.url, [step("find", "fail", home.url, { tokens: queryTokens(input.query) })]);
	const page = await fetcher(new URL(found.url)).catch(() => null);
	const findStep = step("find", "pass", found.url, { via: found.via });
	if (page?.status !== HTTP_OK) {
		return report(input, home.url, [findStep, step("read", "fail", found.url, { status: page?.status ?? 0 })]);
	}
	const words = visibleWordCount(page.body);
	const captcha = captchaMarkers(page);
	const controls = actionControls(page.body, page.url);
	const steps = [
		findStep,
		step("read", words >= READABLE_WORDS && !captcha.includes("challenge-page") ? "pass" : "fail", page.url, {
			words,
			captcha,
		}),
		priceStep(page),
		actionStep(page, controls),
		await conditionsStep(page, fetcher),
		await nextStep(
			controls.find((control) => control.kind === "link"),
			new URL(page.url).origin,
			fetcher,
		),
	];
	return report(input, home.url, steps);
}
