/**
 * Mock for @/server/content-fn used in Storybook stories. The real module reaches
 * the database and the search-volume provider; a prompt's demand then reads as unknown.
 */

export const getPromptDemandFn = async (_args?: { data: { brandId: string; promptId: string } }) => null;
