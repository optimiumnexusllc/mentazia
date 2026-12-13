/** The figures a pitch report shows, computed from the audit's answers. */

import type { ProspectCompetitor, ProspectSummary } from "../../db/schema-portfolio";

export interface SummaryRun {
	prompt: string;
	model: string;
	brandMentioned: boolean;
	competitorsMentioned: readonly string[];
	citedDomains: readonly string[];
}

const TOP_DOMAINS = 10;

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

function countBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
	return items.reduce((groups, item) => groups.set(key(item), [...(groups.get(key(item)) ?? []), item]), new Map());
}

/** Share of voice counts answers naming each company, as the dashboard does: one answer naming two counts for both. */
export function summarizeProspect(
	prospect: { name: string; competitors: readonly ProspectCompetitor[] },
	runs: readonly SummaryRun[],
): ProspectSummary {
	const mentioned = runs.filter((run) => run.brandMentioned).length;
	const voices = [
		{ name: prospect.name, mentions: mentioned, isProspect: true },
		...prospect.competitors.map((competitor) => ({
			name: competitor.name,
			mentions: runs.filter((run) => run.competitorsMentioned.includes(competitor.name)).length,
			isProspect: false,
		})),
	];
	const allVoices = voices.reduce((total, voice) => total + voice.mentions, 0);
	const domains = runs
		.flatMap((run) => [...new Set(run.citedDomains)])
		.reduce((counts, domain) => counts.set(domain, (counts.get(domain) ?? 0) + 1), new Map<string, number>());
	return {
		answers: runs.length,
		visibility: ratio(mentioned, runs.length),
		shareOfVoice: voices
			.map((voice) => ({ ...voice, share: ratio(voice.mentions, allVoices) ?? 0 }))
			.sort((a, b) => b.mentions - a.mentions || Number(b.isProspect) - Number(a.isProspect)),
		models: [...countBy(runs, (run) => run.model)].map(([model, group]) => ({
			model,
			answers: group.length,
			visibility: ratio(group.filter((run) => run.brandMentioned).length, group.length),
		})),
		prompts: [...countBy(runs, (run) => run.prompt)].map(([prompt, group]) => ({
			prompt,
			answers: group.length,
			mentioned: group.filter((run) => run.brandMentioned).length,
			competitors: [...new Set(group.flatMap((run) => run.competitorsMentioned))].sort(),
		})),
		topDomains: [...domains]
			.map(([domain, citations]) => ({ domain, citations }))
			.sort((a, b) => b.citations - a.citations || a.domain.localeCompare(b.domain))
			.slice(0, TOP_DOMAINS),
	};
}
