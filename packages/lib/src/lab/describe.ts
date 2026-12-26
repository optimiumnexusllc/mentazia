import { getModelMeta } from "@workspace/config/models";
import { intlLocale, tl } from "@workspace/i18n";
import type { WatchItem, WatchKind } from "./watch";

const PERCENT = 100;
const pct = (rate: number | undefined) => `${Math.round((rate ?? 0) * PERCENT)} %`;
const points = (item: WatchItem) => Math.round(((item.recentRate ?? 0) - (item.baselineRate ?? 0)) * PERCENT);
const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);
const zText = (z: number | undefined) =>
	Math.abs(z ?? 0).toLocaleString(intlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function shiftWhy(item: WatchItem): string {
	return tl(
		`Sur les 7 derniers jours : ${pct(item.recentRate)} contre ${pct(item.baselineRate)} les 4 semaines d’avant (${signed(points(item))} points, sur ${item.recentRuns ?? 0} réponses). Un tel écart n’arriverait presque jamais par le seul hasard des réponses (écart de ${zText(item.z)} écarts-types).`,
		`Over the last 7 days: ${pct(item.recentRate)} against ${pct(item.baselineRate)} over the 4 weeks before (${signed(points(item))} points, over ${item.recentRuns ?? 0} answers). A gap this large would almost never come from the randomness of answers alone (${zText(item.z)} standard deviations).`,
	);
}

type Description = { title: string; explanation: string };

const DESCRIBE: Record<WatchKind, (item: WatchItem) => Description> = {
	"model-shift": (item) => {
		const engine = getModelMeta(item.subject).label;
		return {
			title:
				item.direction === "up"
					? tl(`Hausse inhabituelle sur ${engine}`, `Unusual rise on ${engine}`)
					: tl(`Chute inhabituelle sur ${engine}`, `Unusual drop on ${engine}`),
			explanation: shiftWhy(item),
		};
	},
	"prompt-shift": (item) => ({
		title:
			item.direction === "up"
				? tl(`Hausse inhabituelle : « ${item.subject} »`, `Unusual rise: “${item.subject}”`)
				: tl(`Chute inhabituelle : « ${item.subject} »`, `Unusual drop: “${item.subject}”`),
		explanation: shiftWhy(item),
	}),
	"competitor-shift": (item) => ({
		title:
			item.direction === "up"
				? tl(`${item.subject} est cité bien plus souvent`, `${item.subject} is named far more often`)
				: tl(`${item.subject} est cité bien moins souvent`, `${item.subject} is named far less often`),
		explanation: shiftWhy(item),
	}),
	"competitor-ahead": (item) => ({
		title: tl(`${item.subject} passe devant vous`, `${item.subject} moves ahead of you`),
		explanation: tl(
			`Cette semaine, ${item.subject} est cité dans ${pct(item.recentRate)} des réponses, vous dans ${pct(item.brandRate)}. Les 4 semaines d’avant, il était derrière (${pct(item.baselineRate)}).`,
			`This week ${item.subject} is named in ${pct(item.recentRate)} of answers, you in ${pct(item.brandRate)}. Over the 4 weeks before, it was behind (${pct(item.baselineRate)}).`,
		),
	}),
	"question-lost": (item) => ({
		title: tl(`Question perdue : « ${item.subject} »`, `Question lost: “${item.subject}”`),
		explanation: tl(
			`Vous étiez cité dans ${pct(item.baselineRate)} des réponses, et dans aucune des ${item.recentRuns ?? 0} réponses de cette semaine. Regardez quelles sources les IA citent désormais pour cette question.`,
			`You were named in ${pct(item.baselineRate)} of answers, and in none of this week’s ${item.recentRuns ?? 0}. Check which sources AI now cites for this question.`,
		),
	}),
	"question-won": (item) => ({
		title: tl(`Question gagnée : « ${item.subject} »`, `Question won: “${item.subject}”`),
		explanation: tl(
			`Jamais cité les 4 semaines d’avant, vous l’êtes dans ${pct(item.recentRate)} des réponses de cette semaine.`,
			`Never named over the 4 weeks before, you are named in ${pct(item.recentRate)} of this week’s answers.`,
		),
	}),
	"new-domain": (item) => ({
		title: tl(`Nouvelle source citée : ${item.subject}`, `New cited source: ${item.subject}`),
		explanation: tl(
			`Les IA ont cité ${item.subject} ${item.citations ?? 0} fois cette semaine, jamais les 4 semaines d’avant. Vérifiez si ce site parle de vous.`,
			`AI cited ${item.subject} ${item.citations ?? 0} times this week, never in the 4 weeks before. Check whether this site mentions you.`,
		),
	}),
	"visibility-spike": (item) => ({
		title:
			item.direction === "up"
				? tl(`Journée inhabituellement haute (${item.subject})`, `Unusually high day (${item.subject})`)
				: tl(`Journée inhabituellement basse (${item.subject})`, `Unusually low day (${item.subject})`),
		explanation: tl(
			`Visibilité de ${pct(item.recentRate)} ce jour-là, loin de la médiane des 14 jours précédents (${zText(item.z)} écarts robustes). Un incident chez un fournisseur ou un changement de modèle peut l’expliquer.`,
			`Visibility of ${pct(item.recentRate)} that day, far from the median of the 14 days before (${zText(item.z)} robust deviations). A provider incident or a model change can explain it.`,
		),
	}),
};

/** A short title and a plain-language reason, in the current locale. */
export function describeWatchItem(item: WatchItem): Description {
	return DESCRIBE[item.kind](item);
}
