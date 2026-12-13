/**
 * The GEO services workflow, with no I/O: which status changes each side may
 * make, and the deliverables proposed from a brand's own data.
 *
 * A deliverable never goes live without the customer's approval:
 *   planned → in_progress → client_review → approved → published
 *                                  ↓ ↑
 *                          changes_requested
 * The team can cancel anything that is not published.
 */

import type { DeliverableKind } from "@workspace/config/geo-services";

export const REQUEST_STATUSES = ["new", "proposal", "active", "paused", "completed", "declined"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const DELIVERABLE_STATUSES = [
	"planned",
	"in_progress",
	"client_review",
	"changes_requested",
	"approved",
	"published",
	"cancelled",
] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];

export type Side = "client" | "team";

const REQUEST_FLOW: Record<RequestStatus, readonly RequestStatus[]> = {
	new: ["proposal", "active", "declined"],
	proposal: ["active", "declined", "new"],
	active: ["paused", "completed"],
	paused: ["active", "completed"],
	completed: ["active"],
	declined: ["new"],
};

export function canMoveRequest(from: string, to: string): boolean {
	return isRequestStatus(from) && isRequestStatus(to) && REQUEST_FLOW[from].includes(to);
}

const TEAM_FLOW: Partial<Record<DeliverableStatus, readonly DeliverableStatus[]>> = {
	planned: ["in_progress", "cancelled"],
	in_progress: ["client_review", "planned", "cancelled"],
	changes_requested: ["in_progress", "client_review", "cancelled"],
	client_review: ["in_progress", "cancelled"],
	approved: ["published", "in_progress", "cancelled"],
	cancelled: ["planned"],
};

const CLIENT_FLOW: Partial<Record<DeliverableStatus, readonly DeliverableStatus[]>> = {
	client_review: ["approved", "changes_requested"],
};

export function canMoveDeliverable(side: Side, from: string, to: string): boolean {
	if (!isDeliverableStatus(from) || !isDeliverableStatus(to)) return false;
	const flow = side === "team" ? TEAM_FLOW : CLIENT_FLOW;
	return flow[from]?.includes(to) ?? false;
}

/** The moves offered to a side from a status, in display order. */
export function nextDeliverableStatuses(side: Side, from: string): DeliverableStatus[] {
	if (!isDeliverableStatus(from)) return [];
	return [...((side === "team" ? TEAM_FLOW : CLIENT_FLOW)[from] ?? [])];
}

export function isRequestStatus(value: unknown): value is RequestStatus {
	return typeof value === "string" && (REQUEST_STATUSES as readonly string[]).includes(value);
}

export function isDeliverableStatus(value: unknown): value is DeliverableStatus {
	return typeof value === "string" && (DELIVERABLE_STATUSES as readonly string[]).includes(value);
}

/** Publishing needs the live address, so the customer can check it. */
export function publishedUrlProblem(url: string): string | null {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" || parsed.protocol === "http:" ? null : "protocol";
	} catch {
		return "invalid";
	}
}

export interface DeliverableProgress {
	total: number;
	published: number;
	awaitingClient: number;
	/** Share of non-cancelled deliverables that are published, 0–100. */
	percent: number;
}

export function deliverableProgress(statuses: readonly string[]): DeliverableProgress {
	const live = statuses.filter((status) => status !== "cancelled");
	const published = live.filter((status) => status === "published").length;
	return {
		total: live.length,
		published,
		awaitingClient: live.filter((status) => status === "client_review").length,
		percent: live.length === 0 ? 0 : Math.round((published / live.length) * 100),
	};
}

// ── Suggestions ────────────────────────────────────────────────────────────

export interface SuggestionInput {
	opportunities: {
		category: "creation" | "existing-content" | "outreach" | "social";
		title: string;
		why: string;
		relatedPrompts: { text: string }[];
		yourCitations: { url: string; domain: string }[];
		competitorCitations: { url: string; domain: string; title: string | null }[];
	}[];
	/** Domains AI cites most for the brand's questions, busiest first. */
	citedDomains: { domain: string; count: number }[];
	/** The brand's own domains, never proposed as places to get listed. */
	ownDomains: string[];
	/** Failing checks of the technical audit. */
	failingChecks: string[];
	/** Key pages Google has not indexed, or Bing never crawled (from Search Console and Bing Webmaster Tools). */
	unindexedPages?: string[];
	/** Pages AI cites that name competitors but not the brand (read by Mentazia). */
	citedPagesWithoutBrand?: {
		url: string;
		domain: string;
		title: string | null;
		citations: number;
		competitors: string[];
	}[];
	/** Pages AI cites that name the brand without linking to it. */
	citedMentionsWithoutLink?: { url: string; domain: string; citations: number }[];
	/** Sites linking to competitors and not to the brand (link index). */
	linkGap?: { domain: string; competitors: string[] }[];
	/** Open errors AI makes about the brand's facts, gravest first, with the domains its wrong answers cite. */
	accuracyErrors?: {
		factLabel: string;
		stated: string;
		expected: string;
		occurrences: number;
		sources: { domain: string; count: number }[];
	}[];
}

export interface SuggestedDeliverable {
	kind: DeliverableKind;
	title: string;
	target: string;
	brief: string;
}

const MAX_SUGGESTIONS = 12;

function sameSite(domain: string, own: readonly string[]): boolean {
	const bare = domain.toLowerCase().replace(/^www\./, "");
	return own.some((site) => {
		const ownBare = site.toLowerCase().replace(/^www\./, "");
		return bare === ownBare || bare.endsWith(`.${ownBare}`);
	});
}

/** "www.abidjan.net" → "abidjan.net", for titles and targets. */
function bareDomain(domain: string): string {
	return domain.toLowerCase().replace(/^www\./, "");
}

const PRESS_HINT =
	/news|actu|presse|press|journal|times|post|magazine|mag|info|media|tribune|abidjan\.net|jeuneafrique/i;
const SOCIAL_HINT = /reddit|linkedin|facebook|youtube|quora|twitter|x\.com|instagram|tiktok|forum/i;

function kindForSite(domain: string): DeliverableKind {
	if (PRESS_HINT.test(domain)) return "press";
	return SOCIAL_HINT.test(domain) ? "social" : "listing";
}

function featuredOn(domain: string, fr: boolean): string {
	return fr ? `Être présent sur ${domain}` : `Get featured on ${domain}`;
}

function technicalSuggestion(failing: readonly string[], fr: boolean): SuggestedDeliverable {
	return {
		kind: "technical",
		title: fr ? "Rendre le site lisible par les moteurs et les IA" : "Make the site readable by search engines and AI",
		target: "",
		brief: fr
			? `Points à corriger d’après l’audit technique : ${failing.join(", ")}.`
			: `Points to fix from the technical audit: ${failing.join(", ")}.`,
	};
}

function indexingSuggestion(pages: readonly string[], fr: boolean): SuggestedDeliverable {
	const listed = pages.slice(0, 5).join(", ");
	const more = pages.length > 5 ? (fr ? ` et ${pages.length - 5} autre(s)` : ` and ${pages.length - 5} more`) : "";
	return {
		kind: "technical",
		title: fr ? `Faire indexer ${pages.length} page(s) clé(s)` : `Get ${pages.length} key page(s) indexed`,
		target: "",
		brief: fr
			? `Absentes de l’index de Google ou jamais explorées par Bing, donc invisibles pour les IA qui s’appuient sur eux : ${listed}${more}.`
			: `Missing from Google’s index or never crawled by Bing, so invisible to the AI built on them: ${listed}${more}.`,
	};
}

/** A site citing competitors but not the brand, turned into outreach. */
function outreachSuggestion(
	page: { domain: string; title: string | null },
	question: string,
	fr: boolean,
): SuggestedDeliverable {
	const named = page.title ? (fr ? ` (« ${page.title} »)` : ` (“${page.title}”)`) : "";
	const about = question ? (fr ? ` Question concernée : « ${question} ».` : ` Question: “${question}”.`) : "";
	return {
		kind: kindForSite(page.domain),
		title: featuredOn(page.domain, fr),
		target: page.domain,
		brief: fr
			? `Les IA citent ${page.domain}${named} pour vos concurrents, pas pour vous.${about}`
			: `AI cites ${page.domain}${named} for your competitors, not for you.${about}`,
	};
}

type Opportunity = SuggestionInput["opportunities"][number];

/** The deliverables one opportunity calls for. */
function opportunitySuggestions(item: Opportunity, ownDomains: readonly string[], fr: boolean): SuggestedDeliverable[] {
	const question = item.relatedPrompts[0]?.text ?? "";
	if (item.category === "social") {
		// The social action already covers the networks it cites.
		return [{ kind: "social", title: item.title, target: question, brief: item.why }];
	}
	const out: SuggestedDeliverable[] = [];
	if (item.category === "creation" || item.category === "existing-content") {
		out.push({
			kind: item.category === "creation" ? "page" : "page-update",
			title: item.title,
			target: question,
			brief: item.why,
		});
	}
	const ownCited = new Set(item.yourCitations.map((page) => bareDomain(page.domain)));
	for (const cited of item.competitorCitations) {
		const domain = bareDomain(cited.domain);
		if (!ownCited.has(domain) && !sameSite(domain, ownDomains)) {
			out.push(outreachSuggestion({ domain, title: cited.title }, question, fr));
		}
	}
	return out;
}

function citedDomainSuggestion(cited: { domain: string; count: number }, fr: boolean): SuggestedDeliverable {
	const domain = bareDomain(cited.domain);
	return {
		kind: kindForSite(domain),
		title: featuredOn(domain, fr),
		target: domain,
		brief: fr
			? `${domain} est cité ${cited.count} fois dans les réponses des IA à vos questions.`
			: `${domain} is cited ${cited.count} times in AI answers to your questions.`,
	};
}

function citedPageSuggestion(
	page: NonNullable<SuggestionInput["citedPagesWithoutBrand"]>[number],
	fr: boolean,
): SuggestedDeliverable {
	const domain = bareDomain(page.domain);
	const rivals = page.competitors.join(", ");
	return {
		kind: kindForSite(domain),
		title: featuredOn(domain, fr),
		target: domain,
		brief: fr
			? `Page citée ${page.citations} fois par les IA, qui nomme ${rivals} mais pas vous : ${page.url}`
			: `Page cited ${page.citations} times by AI, naming ${rivals} but not you: ${page.url}`,
	};
}

function mentionSuggestion(
	page: NonNullable<SuggestionInput["citedMentionsWithoutLink"]>[number],
	fr: boolean,
): SuggestedDeliverable {
	const domain = bareDomain(page.domain);
	return {
		kind: kindForSite(domain),
		title: fr ? `Obtenir un lien depuis ${domain}` : `Get a link from ${domain}`,
		target: domain,
		brief: fr
			? `Cette page citée ${page.citations} fois par les IA vous nomme sans faire de lien vers votre site : ${page.url}`
			: `This page, cited ${page.citations} times by AI, names you without linking to your site: ${page.url}`,
	};
}

function gapSuggestion(site: NonNullable<SuggestionInput["linkGap"]>[number], fr: boolean): SuggestedDeliverable {
	const domain = bareDomain(site.domain);
	const rivals = site.competitors.join(", ");
	return {
		kind: kindForSite(domain),
		title: featuredOn(domain, fr),
		target: domain,
		brief: fr ? `${domain} fait un lien vers ${rivals}, pas vers vous.` : `${domain} links to ${rivals}, not to you.`,
	};
}

type AccuracyError = NonNullable<SuggestionInput["accuracyErrors"]>[number];

const MAX_CORRECTIONS = 3;

/** Where an error most likely comes from: the most cited site in the wrong answers, the brand's own included. */
function correctionTarget(error: AccuracyError): string {
	const top = error.sources[0];
	return top ? bareDomain(top.domain) : "";
}

function wrongFact(error: AccuracyError, fr: boolean): string {
	return fr
		? `« ${error.factLabel} » : les IA disent « ${error.stated} » au lieu de « ${error.expected} » (${error.occurrences} réponse(s))`
		: `“${error.factLabel}”: AI says “${error.stated}” instead of “${error.expected}” (${error.occurrences} answer(s))`;
}

function correctionTitle(errors: AccuracyError[], target: string, own: boolean, fr: boolean): string {
	const what = errors.length === 1 ? (fr ? `« ${errors[0].factLabel} »` : `“${errors[0].factLabel}”`) : null;
	if (!target) {
		return fr
			? `Rétablir ${what ?? `${errors.length} informations`} auprès des IA`
			: `Set ${what ?? `${errors.length} facts`} straight with AI`;
	}
	if (own)
		return fr ? `Corriger ${what ?? "vos informations"} sur votre site` : `Fix ${what ?? "your facts"} on your site`;
	return fr
		? `Faire corriger ${what ?? `${errors.length} informations`} sur ${target}`
		: `Get ${what ?? `${errors.length} facts`} corrected on ${target}`;
}

function correctionBrief(errors: AccuracyError[], target: string, own: boolean, fr: boolean): string {
	const facts = errors.map((error) => wrongFact(error, fr)).join(fr ? " ; " : "; ");
	if (!target) {
		return fr
			? `${facts}. Les réponses ne citent aucune source : publier la bonne valeur sur votre site, vos fiches d’annuaire et vos profils.`
			: `${facts}. The answers cite no source: publish the right value on your site, directory listings and profiles.`;
	}
	if (own) {
		return fr
			? `${facts}. Votre propre site est la source la plus citée dans ces réponses : mettre la page à jour.`
			: `${facts}. Your own site is the source these answers cite most: update the page.`;
	}
	return fr
		? `${facts}. ${target} est la source la plus citée dans ces réponses : demander la correction à ce site.`
		: `${facts}. ${target} is the source these answers cite most: ask this site for a correction.`;
}

/** One deliverable per likely source, naming every wrong fact it spreads. */
function correctionSuggestions(input: SuggestionInput, fr: boolean): SuggestedDeliverable[] {
	const byTarget = new Map<string, AccuracyError[]>();
	for (const error of input.accuracyErrors ?? []) {
		const target = correctionTarget(error);
		byTarget.set(target, [...(byTarget.get(target) ?? []), error]);
	}
	return [...byTarget.entries()].slice(0, MAX_CORRECTIONS).map(([target, errors]) => {
		const own = target !== "" && sameSite(target, input.ownDomains);
		return {
			kind: own ? "page-update" : "correction",
			title: correctionTitle(errors, target, own, fr),
			target,
			brief: correctionBrief(errors, target, own, fr),
		};
	});
}

/** Links still to win: mentions without a link, then sites linking to competitors only. */
function linkSuggestions(input: SuggestionInput, fr: boolean): SuggestedDeliverable[] {
	return [
		...(input.citedMentionsWithoutLink ?? []).slice(0, 2).map((page) => mentionSuggestion(page, fr)),
		...(input.linkGap ?? []).slice(0, 3).map((site) => gapSuggestion(site, fr)),
	];
}

/** Ordered, deduplicated proposals: technical first, then the biggest gaps. */
export function suggestDeliverables(input: SuggestionInput, locale: "fr" | "en"): SuggestedDeliverable[] {
	const fr = locale === "fr";
	const candidates: SuggestedDeliverable[] = [];
	if (input.unindexedPages?.length) candidates.push(indexingSuggestion(input.unindexedPages, fr));
	if (input.failingChecks.length > 0) candidates.push(technicalSuggestion(input.failingChecks, fr));
	// AI spreading wrong facts about the brand does direct harm: corrections come before new ground.
	candidates.push(...correctionSuggestions(input, fr));
	// Pages AI already cites that name competitors and not the brand: the most direct GEO win.
	for (const page of (input.citedPagesWithoutBrand ?? []).slice(0, 4)) candidates.push(citedPageSuggestion(page, fr));
	const coveredBySocial = new Set<string>();
	for (const item of input.opportunities) {
		candidates.push(...opportunitySuggestions(item, input.ownDomains, fr));
		if (item.category === "social") {
			for (const page of item.competitorCitations) coveredBySocial.add(bareDomain(page.domain));
		}
	}
	// The most cited sites overall, when the opportunities did not name them.
	for (const cited of input.citedDomains) {
		if (!sameSite(cited.domain, input.ownDomains)) candidates.push(citedDomainSuggestion(cited, fr));
	}
	candidates.push(...linkSuggestions(input, fr));

	return firstDistinct(candidates, coveredBySocial);
}

/** Drops repeats and networks the social actions already cover, then keeps the first ones. */
function firstDistinct(candidates: SuggestedDeliverable[], coveredBySocial: Set<string>): SuggestedDeliverable[] {
	const seen = new Set<string>();
	const out: SuggestedDeliverable[] = [];
	for (const item of candidates) {
		const key = `${item.kind}:${item.target.toLowerCase() || item.title.toLowerCase()}`;
		const coveredNetwork = item.kind === "social" && item.target !== "" && coveredBySocial.has(item.target);
		if (seen.has(key) || coveredNetwork) continue;
		seen.add(key);
		out.push(item);
		if (out.length === MAX_SUGGESTIONS) break;
	}
	return out;
}
