import { runWithLocale } from "@workspace/i18n/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PromptBudgetNotice, precheckWithinBudget, promptBudgetOf } from "../prompt-budget-notice";

const FREE_PLAN = { entitlements: { maxPrompts: 10 }, usage: { enabledPrompts: 0 } };
const SUGGESTED = 30;

describe("the first-brand wizard's prompt budget", () => {
	it("pre-checks no more suggestions than the plan can still track", () => {
		const suggestions = Array.from({ length: SUGGESTED }, () => ({ enabled: true }));
		const checked = precheckWithinBudget(suggestions, promptBudgetOf(FREE_PLAN));
		expect(checked.filter((item) => item.enabled)).toHaveLength(FREE_PLAN.entitlements.maxPrompts);
		expect(checked).toHaveLength(SUGGESTED);
	});

	it("leaves every suggestion checked when the plan sets no limit", () => {
		const budget = promptBudgetOf({ entitlements: { maxPrompts: null }, usage: { enabledPrompts: 4 } });
		expect(budget).toBeNull();
		expect(precheckWithinBudget([{ enabled: true }], budget)).toEqual([{ enabled: true }]);
	});

	it("counts what other brands already use", () => {
		expect(promptBudgetOf({ entitlements: { maxPrompts: 10 }, usage: { enabledPrompts: 12 } })).toEqual({
			limit: 10,
			remaining: 0,
		});
	});

	it("tells the customer the limit, and what to uncheck when over it", () => {
		const budget = { limit: 10, remaining: 10 };
		const within = runWithLocale("fr", () => renderToStaticMarkup(<PromptBudgetNotice budget={budget} selected={8} />));
		expect(within).toContain("8 / 10");
		expect(within).toContain("jusqu’à 10 prompts");
		const over = runWithLocale("fr", () => renderToStaticMarkup(<PromptBudgetNotice budget={budget} selected={15} />));
		expect(over).toContain("Décochez-en 5");
		const english = runWithLocale("en", () =>
			renderToStaticMarkup(<PromptBudgetNotice budget={budget} selected={15} />),
		);
		expect(english).toContain("Uncheck 5");
	});
});
