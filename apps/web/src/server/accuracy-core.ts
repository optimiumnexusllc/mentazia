/** Open accuracy errors as the API and MCP serve them. */

import { accuracyOverview, listErrors } from "@workspace/lib/facts";
import type * as z from "zod";
import type { brandAccuracyErrorsSchema } from "@/lib/api/schemas/accuracy";

type BrandAccuracyErrors = z.infer<typeof brandAccuracyErrorsSchema>;
type Importance = BrandAccuracyErrors["errors"][number]["importance"];

export async function openAccuracyErrors(brandId: string): Promise<BrandAccuracyErrors> {
	const [overview, errors] = await Promise.all([accuracyOverview(brandId), listErrors(brandId)]);
	return {
		brandId,
		accuracy: overview.rate,
		answersChecked: overview.answers,
		errors: errors.map((error) => ({
			id: error.id,
			fact: error.factLabel,
			category: error.category,
			importance: (["high", "medium", "low"].includes(error.importance) ? error.importance : "medium") as Importance,
			stated: error.stated,
			expected: error.expected,
			status: error.status === "fixing" ? "fixing" : "new",
			firstSeenAt: error.firstSeenAt,
			lastSeenAt: error.lastSeenAt,
			occurrences: error.occurrences,
			models: error.models,
			likelySources: error.sources.map((source) => ({ domain: source.domain, answers: source.count })),
		})),
	};
}
