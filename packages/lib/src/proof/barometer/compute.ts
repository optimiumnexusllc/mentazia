/**
 * The barometer's figures for one panel and month: for each brand, the share of answers that name it, with the
 * 95% interval, overall and per engine. Pure, so the published page and its tests read the same numbers.
 */

import { wholeWordPattern } from "../../mentions";
import { type Interval, wilsonInterval } from "../case-study/stats";

export interface PanelBrand {
	name: string;
	aliases: string[];
}

export interface BarometerAnswer {
	model: string;
	prompt: string;
	text: string | null;
	localization: string | null;
}

export interface BrandFigure {
	name: string;
	mentions: number;
	visibility: number;
	interval: Interval;
	/** Share of all brand mentions in the panel. */
	shareOfVoice: number;
	byEngine: Array<{ model: string; mentions: number; answers: number }>;
}

export interface BarometerSnapshot {
	version: 1;
	month: string;
	sector: { fr: string; en: string };
	country: string;
	language: string;
	answers: number;
	prompts: number;
	engines: string[];
	/** Answers read without the panel's country, which the page discloses. */
	unlocalized: number;
	brands: BrandFigure[];
	sufficient: boolean;
	generatedAt: string;
}

/** Answers below which a month is not published. */
export const MIN_BAROMETER_ANSWERS = 30;

/** Which of the panel's brands an answer names, by name or variant, as whole words. */
export function brandsNamed(text: string, brands: readonly PanelBrand[]): string[] {
	return brands
		.filter((brand) =>
			[brand.name, ...brand.aliases].some((term) => term.trim().length > 1 && wholeWordPattern(term.trim()).test(text)),
		)
		.map((brand) => brand.name);
}

export function computeSnapshot(input: {
	month: string;
	sector: { fr: string; en: string };
	country: string;
	language: string;
	brands: readonly PanelBrand[];
	answers: readonly BarometerAnswer[];
	now: Date;
}): BarometerSnapshot {
	const read = input.answers.filter((answer) => answer.text?.trim());
	const named = read.map((answer) => ({ answer, brands: new Set(brandsNamed(answer.text ?? "", input.brands)) }));
	const engines = [...new Set(read.map((answer) => answer.model))].sort();
	const totalMentions = named.reduce((sum, entry) => sum + entry.brands.size, 0);
	const brands = input.brands
		.map((brand) => {
			const mentions = named.filter((entry) => entry.brands.has(brand.name)).length;
			return {
				name: brand.name,
				mentions,
				visibility: read.length > 0 ? mentions / read.length : 0,
				interval: wilsonInterval(mentions, read.length) ?? { low: 0, high: 0 },
				shareOfVoice: totalMentions > 0 ? mentions / totalMentions : 0,
				byEngine: engines.map((model) => {
					const onEngine = named.filter((entry) => entry.answer.model === model);
					return {
						model,
						answers: onEngine.length,
						mentions: onEngine.filter((entry) => entry.brands.has(brand.name)).length,
					};
				}),
			};
		})
		.sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name));
	return {
		version: 1,
		month: input.month,
		sector: input.sector,
		country: input.country,
		language: input.language,
		answers: read.length,
		prompts: new Set(read.map((answer) => answer.prompt)).size,
		engines,
		unlocalized: read.filter((answer) => answer.localization === "none").length,
		brands,
		sufficient: read.length >= MIN_BAROMETER_ANSWERS,
		generatedAt: input.now.toISOString(),
	};
}
