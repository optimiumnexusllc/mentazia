import { tl } from "@workspace/i18n";
import type { WriteDenialCode } from "@workspace/lib/entitlements";

/**
 * Plan limits reach the browser as a WriteDeniedError with its code and an English
 * message, which is also what the REST API answers. The numbers are read back from
 * that message; without them the wording still holds, only less precise.
 */
// The list after the colon: "Not available on your plan: gemini, claude." gives "gemini, claude"; "No plan." gives nothing.
const OFF_MENU_LIST = /: (.+?)\.?$/;
// The plan names: "is available on the Pro and Business plans." gives "Pro and Business"; "Upgrade." gives nothing.
const PREMIUM_PLANS = /available on the (.+) plans?\./;
// Each whole number: "up to 10 prompts (3 remaining)" gives 10 and 3; "no limit" gives none.
const WHOLE_NUMBER = /\d+/g;

const DENIALS: Record<WriteDenialCode, (message: string) => string> = {
	"no-active-plan": () => tl("Un abonnement actif est nécessaire.", "An active subscription is required."),
	"brand-limit": (message) => {
		const [limit] = numbersIn(message);
		const included =
			limit === undefined
				? tl("Votre offre a atteint sa limite de marques.", "Your plan has reached its brand limit.")
				: tl(
						`Votre offre inclut ${limit} marque${limit > 1 ? "s" : ""}.`,
						`Your plan includes ${limit} brand${limit === 1 ? "" : "s"}.`,
					);
		const next = message.includes("custom plan")
			? tl("Contactez-nous pour une offre sur mesure.", "Talk to us about a custom plan to track more.")
			: tl("Changez d’offre pour en ajouter.", "Upgrade to add more.");
		return `${included} ${next}`;
	},
	"prompt-limit": (message) => {
		const [limit, remaining] = numbersIn(message);
		if (limit === undefined || remaining === undefined) {
			return tl(
				"Votre offre ne suit pas autant de prompts. Désactivez-en d’autres ou changez d’offre.",
				"Your plan doesn’t track that many prompts. Disable other prompts or upgrade.",
			);
		}
		return tl(
			`Votre offre suit jusqu’à ${limit} prompts dans cette organisation (${remaining} restant${remaining > 1 ? "s" : ""}). Désactivez d’autres prompts ou changez d’offre.`,
			`Your plan tracks up to ${limit} prompts across this organization (${remaining} remaining). Disable other prompts or upgrade.`,
		);
	},
	"platform-not-in-plan": (message) => {
		const list = OFF_MENU_LIST.exec(message)?.[1];
		return list
			? tl(`Non disponible avec votre offre : ${list}.`, `Not available on your plan: ${list}.`)
			: tl("Cette plateforme n’est pas disponible avec votre offre.", "This platform isn’t available on your plan.");
	},
	"platform-picks-exceeded": (message) => {
		const [limit] = numbersIn(message);
		return limit === undefined
			? tl(
					"Votre offre ne suit pas autant de plateformes par marque.",
					"Your plan doesn’t track that many platforms per brand.",
				)
			: tl(
					`Votre offre suit jusqu’à ${limit} plateforme${limit > 1 ? "s" : ""} par marque.`,
					`Your plan tracks up to ${limit} platform${limit === 1 ? "" : "s"} per brand.`,
				);
	},
	"premium-not-in-plan": (message) => {
		const plans = PREMIUM_PLANS.exec(message)?.[1];
		return plans
			? tl(
					`Le suivi premium (une réponse sourcée tirée de la recherche web du modèle) est disponible avec les offres ${plans}.`,
					`Premium tracking (a grounded, cited answer from a model’s own web search) is available on the ${plans} plans.`,
				)
			: tl("Le suivi premium n’est pas inclus dans votre offre.", "Premium tracking isn’t included in your plan.");
	},
	"premium-pool-exhausted": (message) => {
		const [pool, remaining] = numbersIn(message);
		if (pool === undefined || remaining === undefined) {
			return tl(
				"Vous n’avez plus de suivis premium disponibles. Ajoutez-en sur la page de facturation ou retirez-en ailleurs.",
				"You have no premium tracking left. Buy more on the billing page or unassign others.",
			);
		}
		return tl(
			`Votre offre couvre ${pool} suivi${pool > 1 ? "s" : ""} premium (prompt × modèle), ${remaining} restant${remaining > 1 ? "s" : ""}. Ajoutez-en sur la page de facturation ou retirez-en ailleurs.`,
			`Your plan covers ${pool} premium prompt/model pairing${pool === 1 ? "" : "s"} (${remaining} remaining). Buy more on the billing page or unassign others.`,
		);
	},
	"cadence-faster-than-plan": (message) => {
		if (message.includes(" week")) return weeklyCadence(message);
		const [runs] = numbersIn(message);
		return runs === undefined
			? tl(
					"Une cadence personnalisée peut seulement ralentir celle de votre offre.",
					"A cadence override can only slow your plan’s down.",
				)
			: tl(
					`Votre offre interroge ${runs} fois par jour ; une cadence personnalisée peut seulement la ralentir.`,
					`Your plan samples ${runs} time${runs === 1 ? "" : "s"} per day; a cadence override can only slow that down.`,
				);
	},
	"prompt-cap": (message) => {
		const [cap, existing] = numbersIn(message);
		return cap === undefined || existing === undefined
			? tl("Cette marque a atteint son nombre maximal de prompts.", "This brand has reached its prompt limit.")
			: tl(
					`Une marque peut avoir au plus ${cap} prompts (celle-ci en a ${existing}).`,
					`A brand may have at most ${cap} prompts (this one has ${existing}).`,
				);
	},
	"competitor-cap": (message) => {
		const [cap] = numbersIn(message);
		return cap === undefined
			? tl("Cette marque a atteint son nombre maximal de concurrents.", "This brand has reached its competitor limit.")
			: tl(`Une marque peut avoir au plus ${cap} concurrents.`, `A brand may have at most ${cap} competitors.`);
	},
};

function weeklyCadence(message: string): string {
	const [runs] = numbersIn(message);
	const rate =
		runs === undefined
			? tl("une fois par semaine", "once a week")
			: tl(`${runs} fois par semaine`, `${runs} times per week`);
	return tl(
		`Votre offre interroge ${rate} ; une cadence personnalisée peut seulement la ralentir.`,
		`Your plan samples ${rate}; a cadence override can only slow that down.`,
	);
}

function numbersIn(message: string): number[] {
	return (message.match(WHOLE_NUMBER) ?? []).map(Number);
}

function isDenialCode(code: unknown): code is WriteDenialCode {
	return typeof code === "string" && Object.hasOwn(DENIALS, code);
}

/** Null for anything that isn't a plan refusal. */
export function writeDenialMessage(error: unknown): string | null {
	if (!(error instanceof Error)) return null;
	const { code } = error as { code?: unknown };
	return isDenialCode(code) ? DENIALS[code](error.message) : null;
}
