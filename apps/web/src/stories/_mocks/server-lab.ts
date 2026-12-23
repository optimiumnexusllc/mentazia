/**
 * Mock for @/server/lab-fn used in Storybook stories. The real module reaches
 * the database and the job queue; the overview's watch panel gets a brand with
 * too little history to forecast and nothing unusual this week.
 */

export const getWatchFn = async (_args?: { data: { brandId: string } }) => ({
	generatedAt: "2026-06-01T00:00:00.000Z",
	horizonDays: 30,
	coverage: 0.8,
	visibility: null,
	shareOfVoice: null,
	items: [],
});
