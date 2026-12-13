/** Mock for @/server/free-plan-fn used in Storybook stories: the real one writes the org's plan. */
export const activateFreePlanFn = async (_args?: { data: { organizationId: string } }) => ({ ok: true as const });
