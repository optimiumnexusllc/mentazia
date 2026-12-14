/** Every page of the acquisition section, as its French/English pair, for the sitemap. */

import { comparePath, countryPath, type Localized, useCasePath } from "../paths";
import { COMPARE_PAGES } from "./comparisons";
import { COUNTRIES } from "./countries";
import { USE_CASES } from "./use-cases";

export function acquisitionPages(): Localized[] {
	return [
		...COMPARE_PAGES.map((page) => comparePath(page.slug)),
		...COUNTRIES.map((country) => countryPath(country.slug)),
		...USE_CASES.map((useCase) => useCasePath(useCase.slug)),
	];
}
