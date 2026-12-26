import { runWithLocale } from "@workspace/i18n/server";
import { resolveEntitlements } from "@workspace/config/entitlements";
import { decideCadenceOverride, WriteDeniedError } from "@workspace/lib/entitlements";
import { describe, expect, it } from "vitest";
import { writeDenialMessage } from "../write-denials";

/** A refusal as it reaches the browser: a plain Error carrying the code it was serialized with. */
function received(code: string, message: string): Error {
	return Object.assign(new Error(message), { code });
}

describe("plan limits shown to a French reader", () => {
	it("says the prompt limit in French, with its numbers", () => {
		const error = received(
			"prompt-limit",
			"Your plan tracks up to 10 prompts across this organization (10 remaining). Disable other prompts or upgrade.",
		);
		expect(runWithLocale("fr", () => writeDenialMessage(error))).toBe(
			"Votre offre suit jusqu’à 10 prompts dans cette organisation (10 restants). Désactivez d’autres prompts ou changez d’offre.",
		);
		expect(runWithLocale("en", () => writeDenialMessage(error))).toBe(error.message);
	});

	it("translates the error thrown on the server too", () => {
		const error = new WriteDeniedError("platform-picks-exceeded", "Your plan tracks up to 1 platform per brand.");
		expect(runWithLocale("fr", () => writeDenialMessage(error))).toBe(
			"Votre offre suit jusqu’à 1 plateforme par marque.",
		);
	});

	it("says a weekly plan's rate as it is, not as zero times a day", () => {
		const weekly = resolveEntitlements({
			mode: "cloud",
			subscription: { status: "active", plan: "pro", periodEnd: new Date("2099-01-01") },
			premiumAddonQuantity: 0,
			overrides: { standardRunsPerDay: 1 / 7 },
			now: new Date("2026-01-01"),
		});
		const decision = decideCadenceOverride(weekly, 24);
		if (decision.allowed) throw new Error("expected a denial");
		expect(decision.message).toBe("Your plan samples once a week; a cadence override can only slow that down.");
		expect(runWithLocale("fr", () => writeDenialMessage(received(decision.code, decision.message)))).toBe(
			"Votre offre interroge une fois par semaine ; une cadence personnalisée peut seulement la ralentir.",
		);
	});

	it.each([
		["no-active-plan", "An active subscription is required."],
		["brand-limit", "Your plan includes 1 brand. Upgrade to add more."],
		["platform-not-in-plan", "Not available on your plan: gemini."],
		["premium-not-in-plan", "Premium tracking — adding a grounded, cited answer — is available on the Pro plans."],
		[
			"premium-pool-exhausted",
			"Your plan covers 20 prompt/model pairings (0 remaining). Buy more on the billing page.",
		],
		["cadence-faster-than-plan", "Your plan samples 1 time per day; a cadence override can only slow that down."],
		["prompt-cap", "A brand may have at most 500 prompts (this one has 500)."],
		["competitor-cap", "A brand may have at most 50 competitors (this would leave 51)."],
	])("never shows the English %s message", (code, message) => {
		const shown = runWithLocale("fr", () => writeDenialMessage(received(code, message)));
		expect(shown).toBeTruthy();
		expect(shown).not.toMatch(/\b(your|plan|upgrade|remaining|brand may)\b/i);
	});

	it("keeps its wording when the message carries no numbers", () => {
		expect(runWithLocale("fr", () => writeDenialMessage(received("prompt-limit", "Limit reached")))).toContain(
			"Votre offre ne suit pas autant de prompts",
		);
	});

	it("leaves other errors alone", () => {
		expect(writeDenialMessage(new Error("Brand not found"))).toBeNull();
		expect(writeDenialMessage(received("unknown-code", "x"))).toBeNull();
	});
});
