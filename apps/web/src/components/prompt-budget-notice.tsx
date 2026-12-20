import { tl } from "@workspace/i18n";
import { cn } from "@workspace/ui/lib/utils";

export interface PromptBudget {
	/** What the plan allows across the organization. */
	limit: number;
	/** What is still free before this save. */
	remaining: number;
}

/** Null when the plan sets no limit, or while it is still unknown: the server still checks on save. */
export function promptBudgetOf(
	state: { entitlements: { maxPrompts: number | null }; usage: { enabledPrompts: number } } | undefined,
): PromptBudget | null {
	const limit = state?.entitlements.maxPrompts;
	if (state === undefined || limit === null || limit === undefined) return null;
	return { limit, remaining: Math.max(0, limit - state.usage.enabledPrompts) };
}

/** Pre-checks only as many suggestions as the plan can still track, in the order they were suggested. */
export function precheckWithinBudget<T extends { enabled: boolean }>(items: T[], budget: PromptBudget | null): T[] {
	if (budget === null) return items;
	return items.map((item, index) => ({ ...item, enabled: index < budget.remaining }));
}

export function PromptBudgetNotice({ budget, selected }: { budget: PromptBudget; selected: number }) {
	const over = selected > budget.remaining;
	return (
		<p
			role="status"
			className={cn(
				"rounded-md border p-2 text-sm",
				over ? "border-red-200 bg-red-50 text-red-800" : "text-muted-foreground",
			)}
		>
			<strong>
				{selected} / {budget.remaining}
			</strong>{" "}
			{over
				? tl(
						`Votre offre suit jusqu’à ${budget.limit} prompts dans cette organisation et il en reste ${budget.remaining}. Décochez-en ${selected - budget.remaining} pour continuer, ou changez d’offre.`,
						`Your plan tracks up to ${budget.limit} prompts in this organization and ${budget.remaining} are left. Uncheck ${selected - budget.remaining} to continue, or upgrade.`,
					)
				: tl(
						`prompts cochés, sur les ${budget.remaining} que votre offre peut encore suivre (jusqu’à ${budget.limit} prompts dans cette organisation).`,
						`prompts checked, out of the ${budget.remaining} your plan can still track (up to ${budget.limit} prompts in this organization).`,
					)}
		</p>
	);
}
