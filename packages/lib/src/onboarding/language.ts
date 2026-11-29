import { getLocale } from "@workspace/i18n";

/** The language the person is using the app in, named for an LLM instruction. */
export function interfaceLanguage(): string {
	return getLocale() === "en" ? "English" : "French";
}
