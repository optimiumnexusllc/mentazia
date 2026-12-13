import { getLocale } from "@workspace/i18n";
import { type AiLocale, isMarketLanguage, LANGUAGES, marketFor } from "../markets";

/** The language the person is using the app in, named for an LLM instruction. */
export function interfaceLanguage(): string {
	return getLocale() === "en" ? "English" : "French";
}

/** The language prompts should be written in: the brand's market's when known. */
export function promptLanguage(market?: AiLocale): string {
	if (!market) return interfaceLanguage();
	return isMarketLanguage(market.language) ? LANGUAGES[market.language].en : interfaceLanguage();
}

/**
 * Local phrasing (a city, the local currency) is what makes a tracked prompt match
 * what buyers there type; forcing it into every prompt would make the set less
 * representative, hence "where it is natural".
 */
export function marketGuidance(locale?: AiLocale): string {
	const market = marketFor(locale?.country);
	if (!market) return "";
	return `\nThe brand's customers are mainly in ${market.en} (main city ${market.city}, currency ${market.currency}). Where it is natural, phrase prompts the way people there search: name the country or a city such as ${market.city} for local services or shops, and quote prices in ${market.currency}, never in another currency. Keep plain category questions without a place name too.\n`;
}
